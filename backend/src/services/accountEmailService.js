"use strict";

const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const { normalizeEmail } = require("../utils/accountEmailAddress");
const { recordAdminSecurityEvent } = require("./adminPermissions");
const { sendEmail } = require("./emailService");
const { emailVerificationEmail, passwordResetEmail } = require("./emailTemplateService");

const genericMessage = "If the account is eligible, an email will be sent. Please check your inbox.";
const tokenPattern = /^[a-f0-9]{64}$/;
const codePattern = /^[0-9]{6}$/;
const hashToken = value => crypto.createHash("sha256").update(value).digest("hex");
const scope = () => new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin;
const validPassword = value => typeof value === "string" && value.length >= 8 &&
  Buffer.byteLength(value, "utf8") <= 72;
const fault = (message, status = 400, code) => Object.assign(new Error(message), { status, code });

function enabled() {
  return process.env.ACCOUNT_EMAIL_ENABLED === "true" &&
    process.env.EMAIL_ENABLED === "true" &&
    tokenPattern.test(process.env.ACCOUNT_EMAIL_KEY || "");
}

function key(label) {
  return crypto.createHmac("sha256", Buffer.from(process.env.ACCOUNT_EMAIL_KEY, "hex"))
    .update("tulinkup-account-email:" + label).digest();
}

function keyedHash(label, ...values) {
  return crypto.createHmac("sha256", key(label)).update(JSON.stringify(values)).digest("hex");
}

function encrypt(value, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key("queue"), iv);
  cipher.setAAD(Buffer.from(JSON.stringify(context)));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function decrypt(value, context) {
  const data = Buffer.from(value, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key("queue"), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(JSON.stringify(context)));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
}

async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function allowOperation(kind, identity, seconds, maximum) {
  const bucket = scope() + ":" + kind + ":" + (identity ? keyedHash("limit", identity) : "global");
  const result = await pool.query(
    `INSERT INTO public.account_email_limits (bucket, window_start, attempts)
     VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2::integer) * $2::integer), 1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET attempts = account_email_limits.attempts + 1
     WHERE account_email_limits.attempts < $3`,
    [bucket, seconds, maximum]
  );
  return result.rowCount === 1;
}

async function limit(kind, source, globalMaximum) {
  if (!enabled()) throw fault("Account email is temporarily unavailable.", 503);
  if (!await allowOperation(kind, null, 60, globalMaximum) ||
      (source && !await allowOperation(kind + "-source", source, 60, 60))) {
    throw fault("Too many requests. Try again shortly.", 429);
  }
}

async function queueEmail(db, email, purpose) {
  const origin = scope();
  const identity = keyedHash("queue-address", email);
  await db.query(
    `INSERT INTO public.account_email_requests (scope, identity_hash, purpose, address_cipher)
     VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [origin, identity, purpose, encrypt(email, [origin, identity, purpose])]
  );
}

async function requestAccountEmail(email, purpose, source) {
  const normalized = normalizeEmail(email);
  if (!normalized) throw fault("Enter a valid email address.");
  await limit("request-" + purpose, source, 180);
  if (await allowOperation("request-address-" + purpose, normalized, 3600, 6)) {
    await queueEmail(pool, normalized, purpose);
  }
}

async function admitRegistration(source, address) {
  await limit("registration", source, 90);
  return allowOperation("registration-address", address, 3600, 6);
}

function codeDigest(userId, email, digest, code) {
  return keyedHash("verification-code", String(userId), email, digest, code);
}

async function issueNext() {
  const origin = scope();
  return transaction(async client => {
    const { rows: [request] } = await client.query(
      `SELECT * FROM public.account_email_requests
       WHERE scope = $1 AND requested_at > now() - interval '15 minutes'
       ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [origin]
    );
    if (!request) return false;
    const { purpose, identity_hash: identity } = request;
    await client.query(
      "DELETE FROM public.account_email_requests WHERE scope = $1 AND identity_hash = $2 AND purpose = $3",
      [origin, identity, purpose]
    );
    let email;
    try {
      email = decrypt(request.address_cipher, [origin, identity, purpose]);
    } catch {
      console.error("Discarded unreadable account email request.");
      return true;
    }

    const { rows: [account] } = await client.query(
      `SELECT u.id, u.email, u.email_verified_at, u.role,
              EXISTS (SELECT 1 FROM public.oauth_accounts o WHERE o.user_id = u.id) AS social,
              EXISTS (SELECT 1 FROM public.admin_email_recovery_grants g
                      WHERE g.user_id = u.id AND g.scope = $2 AND g.email = u.email
                        AND g.consumed_at IS NULL AND g.expires_at > now()) AS recovery_granted
       FROM public.users u WHERE public.account_email_key(u.email) = $1
         AND u.account_status = 'active' FOR UPDATE OF u`, [email, origin]
    );
    if (!account || !["student", "tutor", "admin"].includes(account.role) ||
        (purpose === "verify" && account.email_verified_at) ||
        (purpose === "reset" && (account.social || (account.role === "admin" && !account.recovery_granted)))) return true;

    const token = crypto.randomBytes(32).toString("hex");
    const digest = hashToken(token);
    let code = null;
    if (purpose === "verify") {
      const { rows: [previous] } = await client.query(
        "SELECT code_hash, token_hash, email FROM public.account_email_tokens WHERE user_id = $1 AND purpose = 'verify'",
        [account.id]
      );
      do {
        code = String(crypto.randomInt(1000000)).padStart(6, "0");
      } while (previous?.code_hash && previous.code_hash ===
        codeDigest(account.id, previous.email, previous.token_hash, code));
    }
    await client.query(
      `INSERT INTO public.account_email_tokens
        (user_id, purpose, scope, token_hash, email, expires_at, code_hash, code_expires_at,
         delivery_cipher, delivery_after)
       VALUES ($1, $2, $3, $4, $5, now() + ($6::integer * interval '1 minute'),
               $7, CASE WHEN $7::text IS NOT NULL THEN now() + interval '10 minutes' END,
               $8, now())
       ON CONFLICT (user_id, purpose) DO UPDATE SET
        scope = excluded.scope, token_hash = excluded.token_hash, email = excluded.email,
        requested_at = now(), expires_at = excluded.expires_at, consumed_at = NULL,
        code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at, code_attempts = 0,
        delivery_cipher = excluded.delivery_cipher, delivery_after = now(), delivery_attempts = 0
       WHERE account_email_tokens.requested_at <= now() - interval '60 seconds'`,
      [account.id, purpose, origin, digest, account.email, purpose === "verify" ? 1440 : 30,
        code && codeDigest(account.id, account.email, digest, code),
        encrypt({ token, code }, [origin, String(account.id), purpose, digest])]
    );
    return true;
  });
}

async function deliverNext(deliver = sendEmail) {
  const origin = scope();
  return transaction(async client => {
    // Serialize delivery with reissue and consumption. Resend has a bounded timeout.
    // A newer issuance cannot commit between the eligibility check and provider dispatch.
    const { rows: [user] } = await client.query(
      `SELECT u.id, u.email, u.full_name, u.account_status, u.email_verified_at, u.role
       FROM public.users u JOIN public.account_email_tokens t ON t.user_id = u.id
       WHERE t.scope = $1 AND t.delivery_cipher IS NOT NULL AND t.delivery_after <= now()
       ORDER BY t.delivery_after LIMIT 1 FOR UPDATE OF u SKIP LOCKED`, [origin]
    );
    if (!user) return false;
    const { rows: [job] } = await client.query(
      `SELECT t.*, t.expires_at > clock_timestamp() AND
       (t.code_expires_at IS NULL OR t.code_expires_at > clock_timestamp())
       AND ($3 <> 'admin' OR t.purpose <> 'reset' OR EXISTS (
         SELECT 1 FROM public.admin_email_recovery_grants g
         WHERE g.user_id = t.user_id AND g.scope = t.scope AND g.email = t.email
           AND g.consumed_at IS NULL AND g.expires_at > now()
       )) AS deliverable FROM public.account_email_tokens t
       WHERE user_id = $1 AND scope = $2 AND delivery_cipher IS NOT NULL AND delivery_after <= now()
       ORDER BY delivery_after LIMIT 1 FOR UPDATE`, [user.id, origin, user.role]
    );
    if (!job) return false;
    let retry = false;
    if (job.deliverable && !job.consumed_at && user.email === job.email && user.account_status === "active" &&
        !(job.purpose === "verify" && user.email_verified_at)) {
      try {
        const { token, code } = decrypt(job.delivery_cipher, [origin, String(user.id), job.purpose, job.token_hash]);
        const message = job.purpose === "verify"
          ? emailVerificationEmail({ name: user.full_name, token, code })
          : passwordResetEmail({ name: user.full_name, token, administrator: user.role === "admin" });
        const result = await deliver({ to: user.email, ...message, idempotencyKey: "account:" + job.token_hash });
        retry = !result.sent;
      } catch {
        retry = true;
      }
    }
    const attempt = job.delivery_attempts + 1;
    await client.query(
      `UPDATE public.account_email_tokens
       SET delivery_attempts = $3, delivery_cipher = CASE WHEN $4 THEN delivery_cipher END,
           delivery_after = CASE WHEN $4 THEN now() + ($5::integer * interval '1 second') END
       WHERE user_id = $1 AND purpose = $2`,
      [user.id, job.purpose, attempt, retry && attempt < 5, 15 * 2 ** (attempt - 1)]
    );
    return true;
  });
}

async function runAccountEmailCycle(deliver) {
  if (!enabled()) return;
  await issueNext();
  await deliverNext(deliver);
}

async function cleanAccountEmailQueue() {
  await pool.query("DELETE FROM public.account_email_requests WHERE scope = $1 AND requested_at <= now() - interval '15 minutes'", [scope()]);
  await pool.query("DELETE FROM public.account_email_limits WHERE window_start < now() - interval '2 hours'");
  await pool.query("DELETE FROM public.revoked_auth_sessions WHERE expires_at <= statement_timestamp()");
  await pool.query("DELETE FROM public.admin_mfa_challenges WHERE expires_at <= statement_timestamp()");
  await pool.query("DELETE FROM public.admin_mfa_sessions WHERE expires_at <= statement_timestamp()");
  await pool.query("DELETE FROM public.admin_mfa_step_up WHERE expires_at <= statement_timestamp()");
}

// This reserved value cannot be used as a bcrypt credential. It is written
// only on a new email registration and replaced after proof of mailbox ownership.
const PENDING_PASSWORD_HASH = "pending-email-registration";

async function consumeVerification({ token, code, email, password }, source) {
  return consume({ purpose: "verify", token, code, email, password }, source);
}

// Inspect link requirements without consuming the token or granting a reset.
async function getResetRequirements(token, source) {
  const invalidLink = fault("Invalid or expired link.");
  if (typeof token !== "string" || !tokenPattern.test(token)) throw invalidLink;
  await limit("inspect-reset", source, 180);

  const { rows: [requirements] } = await pool.query(
    `SELECT (u.role = 'admin') AS "requiresRecoveryProof"
     FROM public.account_email_tokens t
     JOIN public.users u ON u.id = t.user_id AND u.email = t.email
     WHERE t.token_hash = $1 AND t.purpose = 'reset' AND t.scope = $2
       AND t.consumed_at IS NULL AND t.expires_at > clock_timestamp()
       AND u.account_status = 'active' AND u.role IN ('student', 'tutor', 'admin')
       AND NOT EXISTS (SELECT 1 FROM public.oauth_accounts o WHERE o.user_id = u.id)
       AND (u.role <> 'admin' OR EXISTS (
         SELECT 1 FROM public.admin_email_recovery_grants g
         WHERE g.user_id = u.id AND g.email = u.email AND g.scope = t.scope
           AND g.consumed_at IS NULL AND g.expires_at > clock_timestamp()
       ))`,
    [hashToken(token), scope()]
  );
  if (!requirements) throw invalidLink;
  return requirements;
}

async function consumeReset({ token, password, recoveryProof }, source) {
  return consume({ purpose: "reset", token, password, recoveryProof }, source);
}

async function consume({ purpose, token, code, email, password, recoveryProof }, source) {
  const byCode = code !== undefined && token === undefined && purpose === "verify";
  const address = byCode ? normalizeEmail(email) : null;
  const invalidLink = fault("Invalid or expired link.");
  const invalidCode = fault("Invalid verification code.");
  if (byCode ? !address || typeof code !== "string" || !codePattern.test(code)
    : typeof token !== "string" || !tokenPattern.test(token)) throw byCode ? invalidCode : invalidLink;
  await limit("redeem-" + purpose, source, 180);
  if (byCode && !await allowOperation("code-address", address, 3600, 15)) {
    throw fault("Too many verification attempts. Try again later.", 429);
  }
  if (purpose === "reset" && !validPassword(password)) {
    throw fault("Use at least 8 characters and no more than 72 UTF-8 bytes.");
  }
  const origin = scope();
  const digest = byCode ? null : hashToken(token);
  const outcome = await transaction(async client => {
    const { rows: [user] } = await client.query(
      `SELECT u.id, u.email, u.role, u.password_hash, u.email_verified_at,
              EXISTS (SELECT 1 FROM public.oauth_accounts o WHERE o.user_id = u.id) AS social
       FROM public.users u WHERE u.account_status = 'active'
         AND (${byCode ? "public.account_email_key(u.email) = $1" : `u.id = (
           SELECT user_id FROM public.account_email_tokens WHERE token_hash = $1 AND purpose = $2 AND scope = $3
         )`}) FOR UPDATE OF u`, byCode ? [address] : [digest, purpose, origin]
    );
    if (!user || !["student", "tutor", "admin"].includes(user.role) ||
        (purpose === "verify" && user.email_verified_at) ||
        (purpose === "reset" && user.social)) return byCode ? invalidCode : invalidLink;

    const { rows: [issued] } = await client.query(
      `SELECT *, expires_at > clock_timestamp() AS valid_link,
       code_expires_at > clock_timestamp() AS valid_code
       FROM public.account_email_tokens WHERE user_id = $1 AND purpose = $2 AND scope = $3
         AND email = $4 AND consumed_at IS NULL FOR UPDATE`, [user.id, purpose, origin, user.email]
    );
    if (byCode) {
      if (!issued?.code_hash) return invalidCode;
      const actual = codeDigest(user.id, user.email, issued.token_hash, code);
      if (!crypto.timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(issued.code_hash, "hex"))) {
        if (issued.valid_code && issued.code_attempts < 5) {
          await client.query(
            "UPDATE public.account_email_tokens SET code_attempts = code_attempts + 1 WHERE user_id = $1 AND purpose = 'verify'",
            [user.id]
          );
        }
        return invalidCode; // Commit the failed attempt.
      }
      if (!issued.valid_code) return fault("This verification code has expired. Request a new email.");
      if (issued.code_attempts >= 5) return fault("Too many incorrect codes. Request a new email.", 429);
    } else if (!issued?.valid_link || issued.token_hash !== digest) {
      return invalidLink;
    }

    const needsInitialPassword = !user.social && user.role !== "admin" &&
      user.password_hash === PENDING_PASSWORD_HASH;
    const mustSetPassword = purpose === "reset" || needsInitialPassword;
    if (mustSetPassword && !validPassword(password)) {
      return fault("Choose a password with at least 8 characters and no more than 72 UTF-8 bytes.", 400, "PASSWORD_REQUIRED");
    }

    if (user.role === "admin" && purpose === "reset") {
      if (typeof recoveryProof !== "string" || !tokenPattern.test(recoveryProof)) return invalidLink;
      const grant = await client.query(
        `UPDATE public.admin_email_recovery_grants SET consumed_at = now()
         WHERE user_id = $1 AND scope = $2 AND email = $3 AND proof_hash = $4
           AND consumed_at IS NULL AND expires_at > now()`,
        [user.id, origin, user.email, hashToken(recoveryProof)]
      );
      if (!grant.rowCount) return invalidLink;
    }

    // Throw here so an invalid new password also rolls back an administrator grant.
    if (purpose === "reset" && await bcrypt.compare(password, user.password_hash)) {
      throw fault("Your new password must be different from your current password.");
    }
    const passwordHash = mustSetPassword ? await bcrypt.hash(password, 12) : null;
    await client.query(
      `UPDATE public.users SET password_hash = COALESCE($2, password_hash),
        email_verified_at = COALESCE(email_verified_at, now()),
        session_version = session_version + 1,
        password_reset_at = CASE WHEN $3 THEN clock_timestamp() ELSE password_reset_at END
       WHERE id = $1`, [user.id, passwordHash, purpose === "reset"]
    );
    await client.query(
      `UPDATE public.account_email_tokens SET consumed_at = now(), delivery_cipher = NULL,
        delivery_after = NULL, code_hash = NULL WHERE user_id = $1 AND consumed_at IS NULL`, [user.id]
    );
    if (purpose === "reset" && user.role === "admin") {
      await client.query("DELETE FROM public.admin_mfa_sessions WHERE user_id = $1", [user.id]);
      await client.query("DELETE FROM public.admin_mfa_challenges WHERE user_id = $1", [user.id]);
      await recordAdminSecurityEvent(client, "password_reset", user.id);
    }
    return user;
  });
  if (outcome instanceof Error) throw outcome;
  try {
    require("../realtime/socketServer").getSocketServer()
      .in("user:" + String(outcome.id)).disconnectSockets(true);
  } catch { /* no local socket server */ }
  if (purpose === "reset") {
    // This notification carries no credential and does not affect recovery success.
    void sendEmail({
      to: outcome.email,
      subject: "Your TuLinkUp password was changed",
      text: "Your TuLinkUp password was changed. If you did not make this change, contact TuLinkUp support.",
      html: "<p>Your TuLinkUp password was changed. If you did not make this change, contact TuLinkUp support.</p>",
      idempotencyKey: "changed:" + digest
    }).catch(() => console.error("Account recovery confirmation email failed."));
  }
}

module.exports = {
  transaction, scope, validPassword, hashToken, PENDING_PASSWORD_HASH, genericMessage, enabled, admitRegistration, queueEmail, requestAccountEmail,
  consumeVerification, getResetRequirements, consumeReset, runAccountEmailCycle, cleanAccountEmailQueue
};

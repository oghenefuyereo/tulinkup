"use strict";
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const { sendEmail, isValidEmail } = require("./emailService");
const { emailVerificationEmail, passwordResetEmail } = require("./emailTemplateService");

const genericMessage = "If the account is eligible, an email will be sent. Please check your inbox.";
const tokenPattern = /^[a-f0-9]{64}$/;
const hashToken = value => crypto.createHash("sha256").update(value).digest("hex");
const scope = () => new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin;
const enabled = () => process.env.ACCOUNT_EMAIL_ENABLED === "true" &&
  process.env.EMAIL_ENABLED === "true";
const validPassword = value => typeof value === "string" && value.length >= 8 &&
  Buffer.byteLength(value, "utf8") <= 72;
function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return isValidEmail(email) ? email : null;
}
function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// Bounded, process-local request budget. Database cooldown applies across instances.
// SMTP/API delivery is deliberately outside the HTTP response and database transaction.
// A restart can lose pending in-memory work; the user can request a new link.
const pending = [];
let draining = false;
let windowStart = 0;
let operations = 0;
function allowOperation() {
  const now = Date.now();
  if (now - windowStart >= 60000) {
    windowStart = now;
    operations = 0;
  }
  if (operations >= 60) return false;
  operations++;
  return true;
}
function queue(task) {
  if (!enabled() || pending.length >= 25) return false;
  pending.push(task);
  if (!draining) {
    draining = true;
    setImmediate(async () => {
      try {
        while (pending.length) {
          const next = pending.shift();
          try { if (enabled()) await next(); }
          catch { console.error("Account email operation failed."); }
        }
      } finally { draining = false; }
    });
  }
  return true;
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
  } finally { client.release(); }
}

async function issue(email, purpose) {
  if (!enabled()) return;
  const token = crypto.randomBytes(32).toString("hex");
  const digest = hashToken(token);
  const user = await transaction(async client => {
    const { rows } = await client.query(
      `SELECT u.id, u.full_name, u.email, u.email_verified_at,
              u.role, u.account_status,
              EXISTS (SELECT 1 FROM public.oauth_accounts o WHERE o.user_id = u.id) AS social
       FROM public.users u WHERE lower(trim(u.email)) = $1 FOR UPDATE OF u`, [email]
    );
    const account = rows[0];
    if (!account || account.account_status !== "active" ||
        !["student", "tutor"].includes(account.role) ||
        (purpose === "verify" && account.email_verified_at) ||
        (purpose === "reset" && account.social)) return null;

    const result = await client.query(
      `INSERT INTO public.account_email_tokens
        (user_id, purpose, scope, token_hash, email, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + ($6::integer * interval '1 minute'))
       ON CONFLICT (user_id, purpose) DO UPDATE SET
        scope = excluded.scope, token_hash = excluded.token_hash,
        email = excluded.email, requested_at = now(),
        expires_at = excluded.expires_at, consumed_at = NULL
       WHERE account_email_tokens.requested_at <= now() - interval '2 minutes'
       RETURNING user_id`,
      [account.id, purpose, scope(), digest, account.email, purpose === "verify" ? 1440 : 30]
    );
    return result.rowCount ? account : null;
  });
  if (!user) return;
  const message = purpose === "verify"
    ? emailVerificationEmail({ name: user.full_name, token })
    : passwordResetEmail({ name: user.full_name, token });
  await sendEmail({ to: user.email, ...message, idempotencyKey: "account:" + digest });
}
function requestAccountEmail(email, purpose) {
  if (!["verify", "reset"].includes(purpose)) throw fault("Invalid request.");
  const normalized = normalizeEmail(email);
  if (!normalized) throw fault("Enter a valid email address.");
  if (!enabled()) throw fault("Account email is temporarily unavailable.", 503);
  if (!allowOperation()) throw fault("Too many requests. Try again shortly.", 429);
  // Same admission logic and response for existing and nonexistent email addresses.
  if (!queue(() => issue(normalized, purpose))) throw fault("Try again shortly.", 503);
}
function scheduleRegistrationVerification(email) {
  const normalized = normalizeEmail(email);
  if (normalized && enabled() && allowOperation()) queue(() => issue(normalized, "verify"));
}
async function consumeAccountToken(token, purpose, password) {
  if (!enabled()) throw fault("Account email is temporarily unavailable.", 503);
  if (!allowOperation()) throw fault("Too many requests. Try again shortly.", 429);
  if (typeof token !== "string" || !tokenPattern.test(token)) throw fault("Invalid or expired link.");
  if (purpose === "reset" && !validPassword(password)) {
    throw fault("Use at least 8 characters and no more than 72 UTF-8 bytes.");
  }
  const digest = hashToken(token);
  const current = await transaction(async client => {
    // Lock order is user then token, matching token issuance.
    const lookup = await client.query(
      `SELECT user_id FROM public.account_email_tokens
       WHERE token_hash = $1 AND purpose = $2 AND scope = $3
       AND consumed_at IS NULL AND expires_at > now()`, [digest, purpose, scope()]
    );
    if (!lookup.rowCount) throw fault("Invalid or expired link.");
    const { rows } = await client.query(
      `SELECT u.id, u.email, u.account_status, u.role, u.password_hash,
              EXISTS (SELECT 1 FROM public.oauth_accounts o WHERE o.user_id = u.id) AS social
       FROM public.users u WHERE u.id = $1 FOR UPDATE OF u`, [lookup.rows[0].user_id]
    );
    const user = rows[0];
    if (!user || user.account_status !== "active" ||
        !["student", "tutor"].includes(user.role) ||
        (purpose === "reset" && user.social)) throw fault("Invalid or expired link.");
    const used = await client.query(
      `UPDATE public.account_email_tokens SET consumed_at = now()
       WHERE user_id = $1 AND token_hash = $2 AND purpose = $3 AND scope = $4
       AND email = $5 AND consumed_at IS NULL AND expires_at > now()
       RETURNING user_id`, [user.id, digest, purpose, scope(), user.email]
    );
    if (!used.rowCount) throw fault("Invalid or expired link.");

    if (purpose === "verify") {
      await client.query(
        "UPDATE public.users SET email_verified_at = now() WHERE id = $1", [user.id]
      );
    } else {
      // bcrypt policy matches the existing login; no raw password or token is persisted.
      if (await bcrypt.compare(password, user.password_hash)) {
        throw fault("Your new password must be different from your current password.");
      }

      const passwordHash = await bcrypt.hash(password, 12);
      await client.query(
        `UPDATE public.users SET password_hash = $2,
         email_verified_at = COALESCE(email_verified_at, now()),
         session_version = session_version + 1, password_reset_at = clock_timestamp()
         WHERE id = $1`, [user.id, passwordHash]
      );
      await client.query(
        `UPDATE public.account_email_tokens SET consumed_at = now()
         WHERE user_id = $1 AND consumed_at IS NULL`, [user.id]
      );
    }
    return user;
  });
  if (purpose === "reset") {
    // Disconnect sockets on this instance immediately. Other instances recheck versions.
    try {
      require("../realtime/socketServer").getSocketServer()
        .in("user:" + String(current.id)).disconnectSockets(true);
    } catch { /* no local socket server */ }
    queue(() => sendEmail({
      to: current.email,
      subject: "Your TuLinkUp password was changed",
      text: "Your TuLinkUp password was changed. If you did not make this change, contact TuLinkUp support.",
      html: "<p>Your TuLinkUp password was changed. If you did not make this change, contact TuLinkUp support.</p>",
      idempotencyKey: "changed:" + digest
    }));
  }
}
module.exports = {
  genericMessage, normalizeEmail, validPassword, requestAccountEmail,
  scheduleRegistrationVerification, consumeAccountToken
};

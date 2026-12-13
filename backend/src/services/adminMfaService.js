"use strict";

const { randomBytes } = require("node:crypto");
const {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} = require("@simplewebauthn/server");
const { transaction } = require("./accountEmailService");
const { recordAdminSecurityEvent } = require("./adminPermissions");
const { digest, isProof, intentDigest, issueAdminSession, consumeStepUp } = require("./adminMfaState");

const invalid = () => ({ failure: true });
const randomProof = () => randomBytes(32).toString("hex");

function relyingParty() {
  const origin = process.env.ADMIN_MFA_ORIGIN;
  const url = new URL(origin);
  if (url.origin !== origin ||
      (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && origin === "http://localhost:3000"))) {
    throw new Error("Administrator authenticator origin unavailable.");
  }
  if (process.env.ADMIN_MFA_RP_ID !== url.hostname) throw new Error("Administrator RP ID unavailable.");
  return { origin, rpID: url.hostname };
}

function atomic(operation) {
  return transaction(async client => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '20s'");
    return operation(client);
  });
}

async function lockAdmin(client, id, version) {
  const { rows: [user] } = await client.query(`
    SELECT u.id, u.role, u.session_version, a.tier
    FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = $1 AND u.role = 'admin' AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL AND u.session_version = $2
    FOR UPDATE OF u
  `, [id, version]);
  return user;
}

async function approval(client, user, purpose, challengeDigest = null) {
  const { rowCount } = await client.query(`
    SELECT 1 FROM public.admin_mfa_approvals a WHERE a.user_id = $1 AND session_version = $2
      AND purpose = $3 AND consumed_at IS NULL AND expires_at > clock_timestamp()
      AND NOT EXISTS (SELECT FROM public.administrator_invitee_approvals p WHERE p.user_id = a.user_id
        AND p.approval_reference = a.approval_reference AND p.challenge_digest IS DISTINCT FROM $4)
    FOR UPDATE OF a
  `, [user.id, user.session_version, purpose, challengeDigest]);
  return rowCount === 1;
}

async function newChallenge(client, user, purpose, session = null, intent = null) {
  const pendingToken = randomProof();
  await client.query(`
    INSERT INTO public.admin_mfa_challenges
      (digest,user_id,session_version,purpose,expires_at,user_handle,session_digest,intent_digest,rp_origin)
    VALUES ($1,$2,$3,$4,clock_timestamp()+interval '5 minutes',$5,$6,$7,$8)
  `, [digest(pendingToken), user.id, user.session_version, purpose, randomBytes(32).toString("base64url"), session, intent, relyingParty().origin]);
  return { pendingToken, purpose };
}

async function beginAdministratorLogin(user) {
  relyingParty();
  return atomic(async client => {
    const current = await lockAdmin(client, user.id, user.session_version);
    if (!current) return invalid();
    await client.query("DELETE FROM public.admin_mfa_challenges WHERE user_id = $1 AND purpose <> 'step_up'", [user.id]);
    const enrolled = await client.query("SELECT 1 FROM public.admin_mfa_credentials WHERE user_id = $1 LIMIT 1", [user.id]);
    return newChallenge(client, current, enrolled.rowCount ? "login" : "enroll");
  });
}

async function activeSession(client, actor) {
  const { rowCount } = await client.query(`
    SELECT 1 FROM public.admin_mfa_sessions WHERE digest = $1 AND user_id = $2 AND session_version = $3
      AND expires_at > clock_timestamp() AND seen_at > clock_timestamp() - interval '15 minutes'
      AND NOT EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = $1)
  `, [actor.sessionDigest, actor.userId, actor.sessionVersion]);
  return rowCount === 1;
}

function withChallenge(token, actor, operation) {
  if (!isProof(token)) return invalid();
  const key = digest(token);
  return atomic(async client => {
    const { rows: [preview] } = await client.query("SELECT user_id,session_version FROM public.admin_mfa_challenges WHERE digest = $1", [key]);
    if (!preview) return invalid();
    const user = await lockAdmin(client, preview.user_id, preview.session_version);
    if (!user) return invalid();
    const { rows: [challenge] } = await client.query(`
      SELECT * FROM public.admin_mfa_challenges WHERE digest = $1
        AND attempts < 5 AND expires_at > clock_timestamp() FOR UPDATE
    `, [key]);
    if (!challenge || challenge.rp_origin !== relyingParty().origin) return invalid();
    if (challenge.purpose === "step_up") {
      if (!actor || actor.sessionDigest !== challenge.session_digest || !await activeSession(client, actor)) return invalid();
    } else if (actor) return invalid();
    return operation(client, user, challenge);
  });
}

async function credentials(client, user) {
  const { rows } = await client.query("SELECT * FROM public.admin_mfa_credentials WHERE user_id = $1", [user.id]);
  return rows;
}

function options(token, actor) {
  const { rpID } = relyingParty();
  return withChallenge(token, actor, async (client, user, challenge) => {
    const registering = challenge.purpose === "enroll" || challenge.purpose === "recover";
    if (registering && (challenge.purpose === "recover" && !challenge.recovery_authorized ||
        !await approval(client, user, challenge.purpose, challenge.digest))) {
      if (challenge.purpose === "enroll" && user.tier === "admin") {
        const invitation = await client.query("SELECT 1 FROM public.admin_invitations WHERE accepted_user_id = $1", [user.id]);
        if (invitation.rowCount) return { approvalRequired: true, enrollmentReference: challenge.digest.slice(0, 16) };
      }
      return { approvalRequired: true };
    }
    if (challenge.options) return { options: challenge.options, registering };
    const entries = await credentials(client, user);
    const result = registering
      ? await generateRegistrationOptions({
        rpID, rpName: "TuLinkUp", userName: "TuLinkUp administrator",
        userID: Buffer.from(challenge.user_handle, "base64url"),
        attestationType: "none",
        authenticatorSelection: { userVerification: "required", residentKey: "discouraged" },
        excludeCredentials: [...entries.map(entry => ({ id: entry.credential_id })), ...challenge.candidates.map(entry => ({ id: entry.id }))],
      })
      : await generateAuthenticationOptions({
        rpID, allowCredentials: entries.map(entry => ({ id: entry.credential_id })), userVerification: "required",
      });
    await client.query("UPDATE public.admin_mfa_challenges SET options = $2 WHERE digest = $1", [challenge.digest, JSON.stringify(result)]);
    return { options: result, registering };
  });
}

async function replaceCodes(client, userId) {
  const codes = Array.from({ length: 8 }, () => randomBytes(16).toString("hex"));
  await client.query("DELETE FROM public.admin_mfa_codes WHERE user_id = $1", [userId]);
  await client.query("INSERT INTO public.admin_mfa_codes (user_id,digest) SELECT $1, unnest($2::text[])", [userId, codes.map(digest)]);
  return codes;
}

async function advanceVersion(client, user) {
  await client.query("UPDATE public.users SET session_version = session_version + 1 WHERE id = $1", [user.id]);
  user.session_version++;
  await client.query("DELETE FROM public.admin_mfa_challenges WHERE user_id = $1", [user.id]);
  await client.query("DELETE FROM public.admin_mfa_sessions WHERE user_id = $1", [user.id]);
}

async function finishEnrollment(client, user, challenge, result) {
  // Accept verified device-bound and synchronized passkeys.
  // Super Admins must still enroll two distinct credentials.
  const { credential } = result.registrationInfo;
  if (challenge.candidates.some(candidate => candidate.id === credential.id) ||
      (await credentials(client, user)).some(entry => entry.credential_id === credential.id)) return invalid();
  const live = await client.query("SELECT 1 FROM public.admin_mfa_challenges WHERE digest = $1 AND expires_at > clock_timestamp()", [challenge.digest]);
  if (!live.rowCount) return invalid();
  const candidates = [...challenge.candidates, {
    id: credential.id, key: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter,
  }];
  if (user.tier === "super_admin" && candidates.length < 2) {
    await client.query("UPDATE public.admin_mfa_challenges SET candidates = $2, options = NULL WHERE digest = $1",
      [challenge.digest, JSON.stringify(candidates)]);
    return { anotherAuthenticator: true };
  }

  const { rowCount } = await client.query(`
    UPDATE public.admin_mfa_approvals SET consumed_at = clock_timestamp() WHERE user_id = $1
      AND session_version = $2 AND purpose = $3 AND consumed_at IS NULL AND expires_at > clock_timestamp()
  `, [user.id, user.session_version, challenge.purpose]);
  if (!rowCount) return invalid();
  if (challenge.purpose === "recover") {
    await client.query("DELETE FROM public.admin_mfa_credentials WHERE user_id = $1", [user.id]);
  }
  for (const candidate of candidates) {
    await client.query(`
      INSERT INTO public.admin_mfa_credentials (credential_id,user_id,user_handle,public_key,signature_count)
      VALUES ($1,$2,$3,$4,$5)
    `, [candidate.id, user.id, challenge.user_handle, Buffer.from(candidate.key, "base64url"), candidate.counter]);
  }
  await advanceVersion(client, user);
  const recoveryCodes = await replaceCodes(client, user.id);
  await recordAdminSecurityEvent(client, challenge.purpose === "recover" ? "mfa_recovered" : "mfa_enrolled", user.id);
  return { token: await issueAdminSession(client, user), recoveryCodes };
}

function finish(token, actor, response) {
  const { origin, rpID } = relyingParty();
  return withChallenge(token, actor, async (client, user, challenge) => {
    if (!challenge.options || !response || typeof response.id !== "string") return invalid();
    const registering = challenge.purpose === "enroll" || challenge.purpose === "recover";
    if (registering && (challenge.purpose === "recover" && !challenge.recovery_authorized ||
        !await approval(client, user, challenge.purpose, challenge.digest))) return invalid();
    // Commit failed attempts too. An invalid assertion cannot be replayed
    // indefinitely by rolling back its attempt counter.
    await client.query("UPDATE public.admin_mfa_challenges SET attempts = attempts + 1 WHERE digest = $1", [challenge.digest]);
    const checks = {
      response, expectedChallenge: challenge.options.challenge, expectedOrigin: origin, expectedRPID: rpID,
      requireUserVerification: true,
    };
    if (registering) {
      let result;
      try { result = await verifyRegistrationResponse(checks); } catch { return invalid(); }
      return result.verified ? finishEnrollment(client, user, challenge, result) : invalid();
    }
    const entry = (await credentials(client, user)).find(item => item.credential_id === response.id);
    if (!entry || (response.response?.userHandle && response.response.userHandle !== entry.user_handle)) return invalid();
    let result;
    try {
      result = await verifyAuthenticationResponse({
        ...checks,
        credential: { id: entry.credential_id, publicKey: new Uint8Array(entry.public_key), counter: Number(entry.signature_count) },
      });
    } catch { return invalid(); }
    if (!result.verified) return invalid();
    const consumed = await client.query(
      "DELETE FROM public.admin_mfa_challenges WHERE digest = $1 AND expires_at > clock_timestamp()", [challenge.digest]
    );
    if (!consumed.rowCount) return invalid();
    await client.query("UPDATE public.admin_mfa_credentials SET signature_count = $2 WHERE credential_id = $1",
      [entry.credential_id, result.authenticationInfo.newCounter]);
    if (challenge.purpose === "step_up") {
      const proof = randomProof();
      await client.query(`
        INSERT INTO public.admin_mfa_step_up (digest,session_digest,intent_digest,expires_at)
        VALUES ($1,$2,$3,clock_timestamp()+interval '2 minutes')
      `, [digest(proof), actor.sessionDigest, challenge.intent_digest]);
      await recordAdminSecurityEvent(client, "mfa_step_up", user.id);
      return { proof };
    }
    await recordAdminSecurityEvent(client, "login", user.id);
    return { token: await issueAdminSession(client, user) };
  });
}

function beginRecovery(token, code) {
  return withChallenge(token, null, async (client, user, challenge) => {
    if (challenge.purpose !== "login" || typeof code !== "string" || !/^[a-f0-9]{32}$/.test(code.trim())) return invalid();
    await client.query("UPDATE public.admin_mfa_challenges SET attempts = attempts + 1 WHERE digest = $1", [challenge.digest]);
    if (!await approval(client, user, "recover")) return invalid();
    const used = await client.query("DELETE FROM public.admin_mfa_codes WHERE user_id = $1 AND digest = $2",
      [user.id, digest(code.trim())]);
    if (!used.rowCount) return invalid();
    await client.query("DELETE FROM public.admin_mfa_challenges WHERE digest = $1", [challenge.digest]);
    const next = await newChallenge(client, user, "recover");
    await client.query("UPDATE public.admin_mfa_challenges SET recovery_authorized = true WHERE digest = $1", [digest(next.pendingToken)]);
    return next;
  });
}

const pricingPolicy = require("./adminPricingPolicy");
const GOVERNANCE = new Set(["admin_invite", "admin_invite_revoke", "admin_invite_resend", "admin_change",
  "admin_role_create", "admin_role_update", "admin_role_retire", "admin_staff"]);
async function beginStepUp(actor, body) {
  const { action, target = null, payload = null } = body ?? {};
  if (action === pricingPolicy.ACTION) {
    if (!pricingPolicy.EDITING_ENABLED || actor.adminAccess?.tier !== "super_admin" || target !== pricingPolicy.TARGET) return invalid();
    try { pricingPolicy.validatePricingBody(payload); } catch { return invalid(); }
  } else if (GOVERNANCE.has(action) ? actor.adminAccess?.tier !== "super_admin" : action !== "regenerate_codes") return invalid();
  const result = await atomic(async client => {
    const user = await lockAdmin(client, actor.userId, actor.sessionVersion);
    if (!user || !await activeSession(client, actor)) return invalid();
    if (action === pricingPolicy.ACTION) {
      if (user.tier !== "super_admin") return invalid();
      const { rows } = await client.query("SELECT * FROM public.platform_settings WHERE id=1 FOR SHARE");
      const current = rows[0];
      if (rows.length !== 1 || current.pricing_editing_ready !== true ||
          current.paid_tutoring_enabled !== false || current.tutor_transfers_enabled !== false ||
          current.pricing_version !== payload.expectedVersion) return invalid();
    }
    await client.query("DELETE FROM public.admin_mfa_challenges WHERE session_digest = $1", [actor.sessionDigest]);
    const challenge = await newChallenge(client, user, "step_up", actor.sessionDigest, intentDigest(action, target, payload));
    return { challenge: challenge.pendingToken };
  });
  return result;
}

async function regenerate(actor, proof) {
  return atomic(async client => {
    const user = await lockAdmin(client, actor.userId, actor.sessionVersion);
    if (!user || !await activeSession(client, actor)) return invalid();
    await consumeStepUp(client, actor, proof, "regenerate_codes");
    await advanceVersion(client, user);
    const recoveryCodes = await replaceCodes(client, user.id);
    await recordAdminSecurityEvent(client, "mfa_codes_regenerated", user.id);
    return { recoveryCodes, token: await issueAdminSession(client, user) };
  });
}

module.exports = { beginAdministratorLogin, options, finish, beginRecovery, beginStepUp, regenerate };

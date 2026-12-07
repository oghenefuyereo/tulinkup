"use strict";

const { createHash } = require("node:crypto");
const { issueSession, sessionDigest, verifySession } = require("./authSessionService");

const digest = value => createHash("sha256").update(value).digest("hex");
const isProof = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function intentDigest(action, target, body = null) {
  return digest(JSON.stringify([action, target, canonical(body)]));
}

async function issueAdminSession(client, user) {
  const token = issueSession(user);
  const claims = verifySession(token);
  await client.query(`
    INSERT INTO public.admin_mfa_sessions (digest,user_id,session_version,expires_at)
    VALUES ($1,$2,$3,to_timestamp($4))
  `, [sessionDigest(claims), user.id, user.session_version, claims.exp]);
  return token;
}

async function consumeStepUp(client, actor, proof, action, target = null, body = null) {
  const result = isProof(proof) && await client.query(`
    DELETE FROM public.admin_mfa_step_up
    WHERE digest = $1 AND session_digest = $2 AND intent_digest = $3 AND expires_at > clock_timestamp()
  `, [digest(proof), actor.sessionDigest, intentDigest(action, target, body)]);
  if (!result?.rowCount) {
    throw Object.assign(new Error("Confirm this action with your authenticator."), { statusCode: 403, code: "ADMIN_STEP_UP_REQUIRED" });
  }
}

module.exports = { digest, isProof, intentDigest, issueAdminSession, consumeStepUp };

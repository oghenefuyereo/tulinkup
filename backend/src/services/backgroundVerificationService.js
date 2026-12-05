"use strict";
const pool = require("../config/db");
const {
  withTutorVerificationTransaction
} = require("./tutorVerificationService");
const {
  verificationError, validateVerificationId, validateStatusTransition
} = require("../utils/tutorVerification");
const { prepareBackgroundEvidence } = require("./backgroundVerificationProvider");

const ENVIRONMENT = "test";
const COLUMNS = "id, verification_type, provider, environment, provider_status, status, submitted_at, reviewed_at, verified_at, expires_at";
function requireSandbox() {
  const allowed = new Set([
    "https://tulinkup-staging.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
  let origin;
  try { origin = new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin; }
  catch { throw verificationError("Background verification sandbox is disabled.", 503); }
  if (process.env.BACKGROUND_VERIFICATION_SANDBOX_ENABLED !== "true" || !allowed.has(origin)) {
    throw verificationError("Background verification sandbox is disabled.", 503);
  }
}
async function audit(client, verificationId, actor, event, previous, next, reason = null) {
  await client.query(
    `INSERT INTO public.tutor_verification_events
      (verification_id, actor_user_id, event_type, previous_status, new_status, reason_code)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [verificationId, actor, event, previous, next, reason]
  );
}

async function startBackgroundVerification(tutorUserId, method) {
  requireSandbox();
  if (!["manual", "certn"].includes(method)) {
    throw verificationError("Unsupported background method.", 400);
  }
  const evidence = prepareBackgroundEvidence(method);
  return withTutorVerificationTransaction(tutorUserId, async (client, id) => {
    // Both methods share one current background submission per tutor and environment.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      ["background-verification:test:" + id]
    );
    const existing = await client.query(
      `SELECT ${COLUMNS} FROM public.tutor_verifications
       WHERE tutor_user_id = $1 AND verification_type = 'background'
         AND environment = $2 AND status IN ('pending','under_review','verified')
       FOR UPDATE`, [id, ENVIRONMENT]
    );
    if (existing.rowCount) {
      return { created: false, verification: existing.rows[0] };
    }
    const count = await client.query(
      `SELECT count(*)::int AS count FROM public.tutor_verifications
       WHERE tutor_user_id = $1 AND verification_type = 'background'
         AND environment = $2 AND submitted_at > now() - interval '24 hours'`,
      [id, ENVIRONMENT]
    );
    if (count.rows[0].count >= 3) {
      throw verificationError("Too many background requests.", 429);
    }
    const result = await client.query(
      `INSERT INTO public.tutor_verifications
        (tutor_user_id, verification_type, provider, environment, provider_status)
       VALUES ($1,'background',$2,$3,$4)
       RETURNING ${COLUMNS}`, [id, evidence.method, ENVIRONMENT, evidence.providerStatus]
    );
    const record = result.rows[0];
    await client.query(
      `INSERT INTO public.background_verification_simulations
        (verification_id, method, evidence_code) VALUES ($1,$2,$3)`,
      [record.id, evidence.method, evidence.evidenceCode]
    );
    await audit(client, record.id, id, "submitted", null, "pending");
    return { created: true, verification: record };
  });
}

// Recheck the administrator inside each transaction, not merely at request entry.
async function withAdminTransaction(adminUserId, action) {
  requireSandbox();
  const id = validateVerificationId(adminUserId);
  const client = await pool.connect();
  let began = false, committing = false, discard;
  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    const result = await client.query(
      "SELECT id FROM public.users WHERE id = $1 AND role = 'admin' AND account_status = 'active' FOR SHARE",
      [id]
    );
    if (result.rowCount !== 1) throw verificationError("Administrator access required.", 403);
    const value = await action(client, id);
    committing = true;
    const commit = await client.query("COMMIT");
    if (commit.command !== "COMMIT") throw new Error("Commit failed.");
    return value;
  } catch (error) {
    if (committing) {
      discard = error;
      throw verificationError("Review outcome requires confirmation. Refresh before retrying.", 503);
    }
    if (began) {
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) { discard = rollbackError; }
    } else discard = error;
    throw error;
  } finally { client.release(discard); }
}

async function listBackgroundReviews(adminUserId) {
  return withAdminTransaction(adminUserId, async client => {
    const { rows } = await client.query(
      `SELECT v.id, v.tutor_user_id, u.full_name AS tutor_name,
              v.provider, v.environment, v.status, v.submitted_at,
              v.reviewed_at, v.expires_at, s.evidence_code,
              coalesce(history.events, '[]'::jsonb) AS events
       FROM public.background_verification_simulations s
       JOIN public.tutor_verifications v ON v.id = s.verification_id
       JOIN public.users u ON u.id = v.tutor_user_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC, e.id DESC) AS events
         FROM (
           SELECT id::text, event_type, previous_status, new_status, reason_code, created_at
           FROM public.tutor_verification_events
           WHERE verification_id = v.id ORDER BY created_at DESC, id DESC LIMIT 20
         ) e
       ) history ON true
       WHERE v.verification_type = 'background' AND v.environment = 'test'
         AND v.provider = s.method
       ORDER BY CASE WHEN v.status IN ('pending','under_review') THEN 0 ELSE 1 END,
         CASE WHEN v.status IN ('pending','under_review') THEN v.submitted_at END ASC,
         v.submitted_at DESC
       LIMIT 100`
    );
    return rows;
  });
}

const ACTIONS = Object.freeze({
  "start-review": { old: "pending", next: "under_review", event: "review_started", reason: null },
  approve: { old: "under_review", next: "verified", event: "verified", reason: "documents_accepted" },
  reject: { old: "under_review", next: "rejected", event: "rejected", reason: "background_check_unconfirmed" },
  resubmit: { old: "under_review", next: "requires_resubmission", event: "resubmission_requested", reason: "additional_information_required" },
  revoke: { old: "verified", next: "revoked", event: "revoked", reason: "verification_revoked" },
  expire: { old: "verified", next: "expired", event: "expired", reason: "verification_expired" },
});

async function reviewBackgroundVerification(adminUserId, verificationId, decision) {
  const id = validateVerificationId(verificationId);
  if (!Object.hasOwn(ACTIONS, decision)) throw verificationError("Invalid review action.", 400);
  const action = ACTIONS[decision];
  return withAdminTransaction(adminUserId, async (client, actor) => {
    const result = await client.query(
      `SELECT v.id, v.status, v.tutor_user_id, v.expires_at,
              (v.expires_at <= now()) AS has_expired
       FROM public.tutor_verifications v
       JOIN public.background_verification_simulations s ON s.verification_id = v.id
       WHERE v.id = $1 AND v.verification_type = 'background'
         AND v.environment = 'test' AND v.provider = s.method FOR UPDATE OF v`, [id]
    );
    const record = result.rows[0];
    if (!record) throw verificationError("Background request not found.", 404);
    if (String(record.tutor_user_id) === actor) throw verificationError("Self review is prohibited.", 403);
    if (record.status !== action.old) throw verificationError("Status changed. Refresh before reviewing.", 409);
    validateStatusTransition(record.status, action.next);
    if (decision === "expire" && record.has_expired !== true) {
      throw verificationError("This verification has not expired.", 409);
    }
    if (decision === "approve") {
      const tutor = await client.query(
        "SELECT id FROM public.users WHERE id = $1 AND role = 'tutor' AND account_status = 'active' FOR SHARE",
        [record.tutor_user_id]
      );
      if (tutor.rowCount !== 1) throw verificationError("Tutor is not active.", 409);
    }
    const updated = await client.query(
      `UPDATE public.tutor_verifications
       SET status = $2, reviewed_at = now(), reviewed_by = $3, updated_at = now(),
           verified_at = CASE WHEN $2 = 'verified' THEN now() ELSE verified_at END,
           expires_at = CASE WHEN $2 = 'verified' THEN now() + interval '1 year' ELSE expires_at END
       WHERE id = $1 AND status = $4 AND environment = 'test' AND verification_type = 'background'
       RETURNING ${COLUMNS}`, [id, action.next, actor, action.old]
    );
    if (updated.rowCount !== 1) throw verificationError("Status changed. Refresh before reviewing.", 409);
    await audit(client, id, actor, action.event, action.old, action.next, action.reason);
    return updated.rows[0];
  });
}
module.exports = {
  startBackgroundVerification, listBackgroundReviews, reviewBackgroundVerification,
};

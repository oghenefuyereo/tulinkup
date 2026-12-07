"use strict";

const { verifyAdminActor } = require("./adminPermissions");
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

function sandboxDisabled() {
  return Object.assign(verificationError("Background verification sandbox is disabled.", 503), {
    code: "BACKGROUND_SANDBOX_DISABLED",
  });
}
function requireSandbox() {
  const allowed = new Set([
    "https://tulinkup-staging.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);
  let origin;
  try { origin = new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin; }
  catch { throw sandboxDisabled(); }
  if (process.env.BACKGROUND_VERIFICATION_SANDBOX_ENABLED !== "true" || !allowed.has(origin)) {
    throw sandboxDisabled();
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

// The existing tutor transaction holds the user row for share. Check the
// session again after acquiring that lock so writes cannot race logout/reset.
function withBackgroundTutor(actor, operation) {
  requireSandbox();
  if (actor?.role !== "tutor" || !Number.isInteger(actor.sessionVersion) ||
      !/^[a-f0-9]{64}$/.test(actor.sessionDigest ?? "")) {
    throw verificationError("Tutor access required.", 403);
  }
  return withTutorVerificationTransaction(actor.userId, async (client, id) => {
    const session = await client.query(`
      SELECT 1 FROM public.users WHERE id = $1 AND session_version = $2
        AND NOT EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = $3)
    `, [id, actor.sessionVersion, actor.sessionDigest]);
    if (session.rowCount !== 1) throw verificationError("Tutor session is no longer authorized.", 403);
    return operation(client, id);
  });
}

async function listTutorBackground(actor) {
  return withBackgroundTutor(actor, async (client, id) => {
    const { rows } = await client.query(`
      WITH recent AS (
        SELECT id, verification_type, provider, environment, status, submitted_at, reviewed_at, verified_at, expires_at,
               status IN ('pending','under_review','verified') AS is_current
        FROM public.tutor_verifications
        WHERE tutor_user_id = $1 AND verification_type = 'background' AND environment = $2
          AND provider = 'manual'
        ORDER BY is_current DESC, submitted_at DESC, id DESC
        LIMIT 100
      )
      SELECT recent.*, decision.reason_code
      FROM recent
      LEFT JOIN LATERAL (
        SELECT reason_code FROM public.tutor_verification_events
        WHERE verification_id = recent.id AND new_status = recent.status
          AND event_type IN ('rejected','resubmission_requested')
        ORDER BY created_at DESC, id DESC LIMIT 1
      ) decision ON true
      ORDER BY recent.submitted_at DESC, recent.id DESC
    `, [id, ENVIRONMENT]);
    const current = rows.findIndex(row => row.is_current);
    const verifications = rows.map(({ is_current, ...record }) => record);
    return { verification: verifications[current === -1 ? 0 : current] ?? null, verifications };
  });
}

async function startBackgroundVerification(actor, method) {
  requireSandbox();
  if (method !== "manual") {
    throw verificationError("Unsupported background method.", 400);
  }
  const evidence = prepareBackgroundEvidence(method);
  return withBackgroundTutor(actor, async (client, id) => {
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
async function withAdminTransaction(authorization, permission, action) {
  requireSandbox();
  const id = validateVerificationId(authorization?.userId);
  const client = await pool.connect();
  let began = false, committing = false, discard;
  try {
    await client.query("BEGIN");
    began = true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    await verifyAdminActor(client, authorization, permission);
    const value = await action(client, id);
    committing = true;
    const commit = await client.query("COMMIT");
    if (commit.command !== "COMMIT") throw new Error("Commit failed.");
    return value;
  } catch (error) {
    if (committing) {
      discard = error;
      throw Object.assign(verificationError("Review outcome requires confirmation. Refresh before retrying.", 503), {
        code: "VERIFICATION_COMMIT_UNCERTAIN",
      });
    }
    if (began) {
      try { await client.query("ROLLBACK"); }
      catch (rollbackError) { discard = rollbackError; }
    } else discard = error;
    throw error;
  } finally { client.release(discard); }
}

async function listBackgroundReviews(authorization) {
  return withAdminTransaction(authorization, "verification.read", async client => {
    const { rows } = await client.query(
      `SELECT v.id, v.tutor_user_id, u.full_name AS tutor_name,
              v.provider, v.environment, v.status, v.submitted_at,
              v.reviewed_at, v.expires_at, s.evidence_code,
              coalesce(history.events, '[]'::jsonb) AS events
       FROM public.background_verification_simulations s
       JOIN public.tutor_verifications v ON v.id = s.verification_id
       JOIN public.users u ON u.id = v.tutor_user_id
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC, e.id::bigint DESC) AS events
         FROM (
           SELECT id::text, event_type, previous_status, new_status, reason_code, created_at
           FROM public.tutor_verification_events event
           WHERE event.verification_id = v.id
           ORDER BY event.created_at DESC, event.id DESC LIMIT 20
         ) e
       ) history ON true
       WHERE v.verification_type = 'background' AND v.environment = 'test'
         AND v.provider = s.method
       ORDER BY CASE WHEN v.status IN ('pending','under_review') THEN 0 ELSE 1 END,
         CASE WHEN v.status IN ('pending','under_review') THEN v.submitted_at END ASC,
         v.submitted_at DESC, v.id DESC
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

async function reviewBackgroundVerification(authorization, verificationId, decision) {
  const id = validateVerificationId(verificationId);
  if (!Object.hasOwn(ACTIONS, decision)) throw verificationError("Invalid review action.", 400);
  const action = ACTIONS[decision];
  return withAdminTransaction(authorization, "verification.review", async (client, actor) => {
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
       SET status = $2::varchar, reviewed_at = now(), reviewed_by = $3, updated_at = now(),
           verified_at = CASE WHEN $2::varchar = 'verified' THEN now() ELSE verified_at END,
           expires_at = CASE WHEN $2::varchar = 'verified' THEN now() + interval '1 year' ELSE expires_at END
       WHERE id = $1 AND status = $4 AND environment = 'test' AND verification_type = 'background'
       RETURNING ${COLUMNS}`, [id, action.next, actor, action.old]
    );
    if (updated.rowCount !== 1) throw verificationError("Status changed. Refresh before reviewing.", 409);
    await audit(client, id, actor, action.event, action.old, action.next, action.reason);
    return updated.rows[0];
  });
}
module.exports = {
  listTutorBackground, startBackgroundVerification, listBackgroundReviews, reviewBackgroundVerification,
};

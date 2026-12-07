"use strict";
const { withAdminTransaction, validateAdminId } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
const { recordAdminAudit } = require("./adminAuditService");

// Internal audited sandbox reader. Migration and runtime validation required before activation.
async function readTutorBackgroundReview(actor, tutorUserId, database) {
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") {
    throw Object.assign(new Error("Screening unavailable."), {statusCode:503});
  }
  const id = validateAdminId(tutorUserId);
  return withAdminTransaction(actor?.userId, async client => {
    await verifyAdminActor(client, actor, "tutors.read");
    await verifyAdminActor(client, actor, "verification.read");
    const {rows} = await client.query(`SELECT v.id, v.status,
      v.submitted_at, v.reviewed_at, v.verified_at, v.expires_at,
      s.evidence_code,
      COALESCE(history.events, '[]'::jsonb) AS events
      FROM public.tutor_verifications v
      JOIN public.background_verification_simulations s ON s.verification_id = v.id
      JOIN public.users u ON u.id = v.tutor_user_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC, e.id::bigint DESC) AS events
        FROM (SELECT id::text, event_type, previous_status, new_status, reason_code, created_at
          FROM public.tutor_verification_events WHERE verification_id = v.id
          ORDER BY created_at DESC, id DESC LIMIT 20) e
      ) history ON true
      WHERE v.tutor_user_id = $1::bigint AND u.role = 'tutor'
        AND v.verification_type = 'background' AND v.environment = 'test'
        AND v.provider = 'manual' AND s.method = 'manual'
      ORDER BY v.submitted_at DESC, v.id DESC LIMIT 100`, [id]);
    for (const row of rows) {
      await recordAdminAudit(client, {
        adminId: actor.userId,
        action: "TUTOR_BACKGROUND_REVIEWED",
        targetType: "tutor_verification",
        targetId: row.id,
        previousValues: {status: row.status},
        newValues: {status: row.status},
        metadata: {source: "admin_api"}
      });
    }
    return {provider:"manual", environment:"test", eligibleForLiveApproval:false, history:rows.map(({id, events, ...row}) => ({...row, events:events.map(({id: eventId, ...event}) => event)}))};
  }, database);
}
module.exports = { readTutorBackgroundReview };

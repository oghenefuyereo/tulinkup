"use strict";
const { withAdminTransaction, validateAdminId } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
const { recordAdminAudit } = require("./adminAuditService");

// Internal sandbox screening reader. Do not expose until access auditing is connected.
async function readTutorIdentityReview(actor, tutorUserId, database) {
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") {
    throw Object.assign(new Error("Screening unavailable."), { statusCode: 503 });
  }
  const id = validateAdminId(tutorUserId);
  return withAdminTransaction(actor?.userId, async client => {
    await verifyAdminActor(client, actor, "tutors.read");
    await verifyAdminActor(client, actor, "verification.read");
    const result = await client.query(`SELECT v.id, v.status, v.submitted_at,
      v.updated_at, v.verified_at, v.expires_at
      FROM public.tutor_verifications v
      JOIN public.users u ON u.id = v.tutor_user_id
      WHERE v.tutor_user_id = $1 AND u.role = 'tutor'
        AND v.verification_type = 'identity' AND v.provider = 'didit'
        AND v.environment = 'test'
      ORDER BY v.submitted_at DESC, v.id DESC LIMIT 100`, [id]);
    for (const row of result.rows) {
      await recordAdminAudit(client, {
        adminId: actor.userId,
        action: "TUTOR_IDENTITY_REVIEWED",
        targetType: "tutor_verification",
        targetId: row.id,
        previousValues: { status: row.status },
        newValues: { status: row.status },
        metadata: { source: "admin_api" }
      });
    }
    return { provider: "didit", environment: "test", eligibleForLiveApproval: false,
      history: result.rows.map(({ id: verificationId, ...row }) => row) };
  }, database);
}
module.exports = { readTutorIdentityReview };

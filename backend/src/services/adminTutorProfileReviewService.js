"use strict";
const { withAdminTransaction } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
const { recordAdminAudit } = require("./adminAuditService");
const { validateAuditId } = require("./adminAuditValidationService");
async function readTutorProfile(actor, tutorUserId, database) {
  const id = validateAuditId(tutorUserId);
  return withAdminTransaction(actor?.userId, async (client, adminId) => {
    await verifyAdminActor(client, actor, "tutors.read");
    await verifyAdminActor(client, actor, "verification.read");
    const result = await client.query(`SELECT tp.id, tp.user_id, tp.display_name,
      tp.title, tp.location, COALESCE(NULLIF(tp.biography,''),tp.bio) AS biography, tp.qualifications, tp.experience,
      tp.hourly_rate, tp.availability_status, tp.approval_status, tp.profile_image_url,
      CASE WHEN u.role='student' THEN to_json(string_to_array(tp.subject, ', ')) ELSE COALESCE((SELECT json_agg(s.name ORDER BY s.name)
        FROM public.tutor_subjects ts JOIN public.subjects s ON s.id=ts.subject_id
        WHERE ts.tutor_profile_id=tp.id), '[]'::json) END AS subjects
      FROM public.tutor_profiles tp JOIN public.users u ON u.id=tp.user_id
      WHERE tp.user_id=$1::bigint AND (u.role='tutor' OR (u.role='student' AND public.personal_educator_application_status(u.id) NOT IN ('draft')))`, [id]);
    if (result.rowCount !== 1) throw Object.assign(new Error("Tutor profile unavailable."), {statusCode:404});
    const profile = result.rows[0];
    const snapshot = {approval_status:profile.approval_status};
    await recordAdminAudit(client, {adminId, action:"TUTOR_PROFILE_VIEWED", targetType:"tutor_profile",
      targetId:profile.id, previousValues:snapshot, newValues:snapshot, metadata:{source:"admin_api"}});
    return profile;
  }, database);
}
module.exports = { readTutorProfile };

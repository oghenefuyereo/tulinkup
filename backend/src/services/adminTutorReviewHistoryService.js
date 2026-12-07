"use strict";
const { withAdminTransaction, validateAdminId } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
function fail(message,statusCode) { return Object.assign(new Error(message),{statusCode}); }
async function readReviewHistory(actor, applicationId, database) {
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") throw fail("Screening unavailable.",503);
  const adminId = validateAdminId(actor?.userId);
  const id = validateAdminId(applicationId);
  return withAdminTransaction(adminId, async client => {
    for (const permission of ["tutors.read","verification.read","verification.review"]) await verifyAdminActor(client,actor,permission);
    const application = await client.query(`SELECT revision,status FROM public.tutor_applications
      WHERE id=$1 AND environment='test' AND status <> 'draft'
      AND submitted_at IS NOT NULL AND tutor_user_id <> $2 FOR SHARE`,[id,adminId]);
    if (application.rowCount !== 1) throw fail("Application not found.",404);
    const notes = await client.query(`SELECT private_notes,created_at FROM public.tutor_application_reviews
      WHERE application_id=$1 AND private_notes IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 51`,[id]);
    const events = await client.query(`SELECT event_type,created_at FROM public.tutor_application_events
      WHERE application_id=$1 ORDER BY created_at DESC,id DESC LIMIT 101`,[id]);
    const audit = await client.query(`INSERT INTO public.tutor_application_events
      (application_id,actor_user_id,event_type) VALUES ($1,$2,'review_accessed')`,[id,adminId]);
    if (audit.rowCount !== 1) throw fail("Review audit failed.",503);
    return {environment:"test",revision:application.rows[0].revision,status:application.rows[0].status,
      notes:notes.rows.slice(0,50),events:events.rows.slice(0,100),
      moreNotes:notes.rows.length>50,moreEvents:events.rows.length>100};
  },database);
}
module.exports = {readReviewHistory};

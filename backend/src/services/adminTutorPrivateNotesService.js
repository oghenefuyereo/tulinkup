"use strict";
const { withAdminTransaction, validateAdminId } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
function fail(message, statusCode) { return Object.assign(new Error(message), {statusCode}); }
function validateNote(body) {
  if (!body || Object.getPrototypeOf(body) !== Object.prototype || Reflect.ownKeys(body).length !== 1) throw fail("Invalid note.",400);
  const field = Object.getOwnPropertyDescriptor(body,"note");
  if (!field || !Object.hasOwn(field,"value") || typeof field.value !== "string" || field.value.length > 10000 || field.value.includes("\u0000") || !field.value.trim()) throw fail("Invalid note.",400);
  return field.value.trim();
}
async function addPrivateNote(actor, applicationId, body, database) {
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED !== "true") throw fail("Screening unavailable.",503);
  const adminId = validateAdminId(actor?.userId);
  const id = validateAdminId(applicationId);
  const note = validateNote(body);
  return withAdminTransaction(adminId, async (client) => {
    for (const permission of ["tutors.read","verification.read","verification.review"]) await verifyAdminActor(client, actor, permission);
    const result = await client.query(`SELECT id FROM public.tutor_applications
      WHERE id=$1 AND environment='test' AND submitted_at IS NOT NULL
      AND status IN ('submitted','under_review','resubmitted') AND tutor_user_id <> $2
      FOR SHARE`, [id,adminId]);
    if (result.rowCount !== 1) throw fail("Reviewable application not found.",404);
    const inserted = await client.query(`INSERT INTO public.tutor_application_reviews
      (application_id,reviewer_user_id,private_notes) VALUES ($1,$2,$3)`,[id,adminId,note]);
    if (inserted.rowCount !== 1) throw fail("Note could not be saved.",503);
    const event = await client.query(`INSERT INTO public.tutor_application_events
      (application_id,actor_user_id,event_type) VALUES ($1,$2,'review_note_added')`,[id,adminId]);
    if (event.rowCount !== 1) throw fail("Note audit failed.",503);
    return {saved:true};
  }, database);
}
module.exports = {addPrivateNote, validateNote};

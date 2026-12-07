"use strict";
const { withAdminTransaction, validateAdminId } = require("./adminTransactionService");
const { verifyAdminActor } = require("./adminPermissions");
function fail(message,statusCode) { return Object.assign(new Error(message),{statusCode}); }
function validateRequest(body) {
  if (!body || Object.getPrototypeOf(body)!==Object.prototype || Reflect.ownKeys(body).length!==2) throw fail("Invalid request.",400);
  const f=Object.getOwnPropertyDescriptor(body,"feedback"), v=Object.getOwnPropertyDescriptor(body,"expectedVersion");
  if (!f || !v || !Object.hasOwn(f,"value") || !Object.hasOwn(v,"value") || typeof f.value!=="string" || !f.value.trim() || f.value.length>4000 || f.value.includes("\u0000") || !Number.isInteger(v.value) || v.value<1 || v.value>=2147483647) throw fail("Invalid request.",400);
  return {feedback:f.value.trim(),expectedVersion:v.value};
}
async function requestInformation(actor,applicationId,body,database) {
  if (process.env.TUTOR_APPLICATION_SANDBOX_ENABLED!=="true") throw fail("Screening unavailable.",503);
  const id=validateAdminId(applicationId), adminId=validateAdminId(actor?.userId);
  const {feedback,expectedVersion}=validateRequest(body);
  return withAdminTransaction(adminId,async client=>{
    for (const p of ["tutors.read","verification.read","verification.review"]) await verifyAdminActor(client,actor,p);
    const found=await client.query("SELECT tutor_user_id FROM public.tutor_applications WHERE id=$1 AND environment='test' AND tutor_user_id<>$2",[id,adminId]);
    if(found.rowCount!==1) throw fail("Application not found.",404);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('tulinkup:application:' || $1::text,0))",[found.rows[0].tutor_user_id]);
    const current=await client.query("SELECT id,status,write_version FROM public.tutor_applications WHERE tutor_user_id=$1 AND environment='test' ORDER BY revision DESC LIMIT 1",[found.rows[0].tutor_user_id]);
    const row=current.rows[0];
    if(!row || String(row.id)!==String(id) || row.write_version!==expectedVersion || !['submitted','under_review','resubmitted'].includes(row.status)) throw fail("Application changed. Refresh before reviewing.",409);
    const inserted=await client.query("INSERT INTO public.tutor_application_information_requests (application_id,reviewer_user_id,feedback) VALUES ($1,$2,$3) ON CONFLICT (application_id) DO NOTHING",[id,adminId,feedback]);
    if(inserted.rowCount!==1) throw fail("Information already requested.",409);
    const updated=await client.query("UPDATE public.tutor_applications SET status='information_required',updated_at=now(),write_version=write_version+1 WHERE id=$1 AND environment='test' AND status=$2 AND write_version=$3",[id,row.status,expectedVersion]);
    if(updated.rowCount!==1) throw fail("Application changed.",409);
    const event=await client.query("INSERT INTO public.tutor_application_events (application_id,actor_user_id,event_type) VALUES ($1,$2,'information_requested')",[id,adminId]);
    if(event.rowCount!==1) throw fail("Audit unavailable.",503);
    return {requested:true};
  },database);
}
module.exports={requestInformation,validateRequest};

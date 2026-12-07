"use strict";
const { withTutorVerificationTransaction } = require("./tutorVerificationService");
const { validateApplicationAnswers } = require("../utils/tutorApplicationValidation");
const fields = "id, revision, status, questionnaire_version, write_version, answers, declared, environment, created_at, updated_at, submitted_at";
function conflict() { return Object.assign(new Error("Application changed. Refresh before continuing."), {statusCode:409}); }
async function latest(client,id) {
  const result=await client.query(`SELECT ${fields} FROM public.tutor_applications WHERE tutor_user_id=$1 AND environment='live' ORDER BY revision DESC LIMIT 1`,[id]);
  return result.rows[0] || null;
}
async function recordApplicationEvent(client,id,applicationId,event) {
  await client.query("INSERT INTO public.tutor_application_events (application_id,actor_user_id,event_type) VALUES ($1,$2,$3)",[applicationId,id,event]);
}
async function getMyApplication(userId,database) {
  return withTutorVerificationTransaction(userId,latest,database);
}
async function getMyApplicationOverview(userId,database) {
  return withTutorVerificationTransaction(userId,async(client,id)=>{
    const application=await latest(client,id);

    const result=await client.query(
      "SELECT approval_status FROM public.tutor_profiles WHERE user_id=$1",
      [id]
    );

    const profileApproval=result.rows[0]?.approval_status ?? null;

    if(result.rows.length>1 ||
       (profileApproval!==null &&
        !["pending","approved","rejected"].includes(profileApproval))) {
      throw Object.assign(new Error("Approval status unavailable"),{statusCode:503});
    }

    return {application,profileApproval};
  },database);
}

async function writeApplication(userId,body,submitting,database) {
  const data=validateApplicationAnswers(body,submitting);
  return withTutorVerificationTransaction(userId,async(client,id)=>{
    // Serialize application writes per tutor without upgrading the shared user-row lock.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('tulinkup:application:' || $1::text,0))",[id]);
    const current=await latest(client,id);
    if(current && current.status!=="draft") throw conflict();
    if(data.expectedVersion !== (current ? current.write_version : 0)) throw conflict();
    let row;
    if(!current) {
      const result=await client.query(`INSERT INTO public.tutor_applications (tutor_user_id,revision,answers,declared,environment) VALUES ($1,1,$2::jsonb,$3,'live') RETURNING ${fields}`,[id,JSON.stringify(data.answers),data.declared]);
      row=result.rows[0];
      await recordApplicationEvent(client,id,row.id,"draft_created");
    } else {
      const result=await client.query(`UPDATE public.tutor_applications SET answers=$1::jsonb,declared=$2,write_version=write_version+1,updated_at=clock_timestamp() WHERE id=$3 AND tutor_user_id=$4 AND status='draft' AND environment='live' RETURNING ${fields}`,[JSON.stringify(data.answers),data.declared,current.id,id]);
      if(result.rowCount!==1) throw conflict();
      row=result.rows[0];
      await recordApplicationEvent(client,id,row.id,"draft_saved");
    }
    if(submitting) {
      const result=await client.query(`UPDATE public.tutor_applications SET status='submitted',submitted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND tutor_user_id=$2 AND status='draft' AND environment='live' RETURNING ${fields}`,[row.id,id]);
      if(result.rowCount!==1) throw conflict();
      row=result.rows[0];
      await recordApplicationEvent(client,id,row.id,"submitted");
    }
    return row;
  },database);
}
function saveApplicationDraft(userId,body,database) { return writeApplication(userId,body,false,database); }
function submitApplication(userId,body,database) { return writeApplication(userId,body,true,database); }
module.exports={getMyApplication,getMyApplicationOverview,saveApplicationDraft,submitApplication};

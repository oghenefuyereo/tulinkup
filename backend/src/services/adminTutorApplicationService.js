"use strict";
const pool = require("../config/db");
const { verifyAdminActor } = require("./adminPermissions");
function error(message, statusCode) { return Object.assign(new Error(message), {statusCode}); }
async function readApplication(actor, applicationId, database, byTutor) {
  if (typeof applicationId !== "string" || !/^[1-9][0-9]{0,18}$/.test(applicationId) || BigInt(applicationId) > 9223372036854775807n) throw error("Invalid application ID.",400);
  const client = await database.connect();
  let begun = false;
  let discard;
  try {
    await client.query("BEGIN"); begun = true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await verifyAdminActor(client, actor, "tutors.read");
    await verifyAdminActor(client, actor, "verification.read");
    const result = await client.query(`SELECT id, tutor_user_id, revision, status, questionnaire_version, answers, declared, environment, submitted_at, write_version
      FROM public.tutor_applications WHERE ${byTutor ? 'tutor_user_id' : 'id'}=$1 AND environment='test' AND status <> 'draft' AND submitted_at IS NOT NULL ORDER BY revision DESC LIMIT 1`, [applicationId]);
    if (result.rowCount !== 1) throw error("Application not found.",404);
    const row = result.rows[0];
    await client.query("INSERT INTO public.tutor_application_events (application_id, actor_user_id, event_type) VALUES ($1,$2,'review_accessed')", [row.id, actor.userId]);
    let committed;
    try {
      committed = await client.query("COMMIT");
      if (committed.command !== "COMMIT") throw new Error("Unexpected commit result");
    } catch (commitError) {
      discard = commitError;
      begun = false;
      throw error("Review unavailable.",503);
    }
    begun = false;
    return row;
  } catch (err) {
    if (begun) { try { await client.query("ROLLBACK"); } catch (rollbackError) { discard = rollbackError; } }
    throw err;
  } finally { client.release(discard); }
}
function readSubmittedApplication(actor, id, database = pool) {
  return readApplication(actor, id, database, false);
}
function readLatestTutorApplication(actor, id, database = pool) {
  return readApplication(actor, id, database, true);
}
module.exports = { readSubmittedApplication, readLatestTutorApplication };

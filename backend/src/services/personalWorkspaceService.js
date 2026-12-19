"use strict";

const modes = new Set(["learner", "educator", "professional"]);
function validMode(value) { return typeof value === "string" && modes.has(value); }
function fail(status) { return Object.assign(new Error("Workspace preference unavailable."), {status}); }
async function saveWorkspaceMode(database, user, body) {
  if (!user?.userId || !["student","tutor"].includes(user.role) ||
      user.verificationRequired || !Number.isInteger(user.sessionVersion)) throw fail(403);
  if (!body || Array.isArray(body) || Object.keys(body).length !== 1 || !validMode(body.mode)) throw fail(400);
  try {
    const result = await database.query("SELECT public.set_personal_workspace_mode($1,$2,$3) AS mode",
      [user.userId, user.sessionVersion, body.mode]);
    if (result.rows[0]?.mode !== body.mode) throw fail(503);
    return result.rows[0].mode;
  } catch (error) {
    if (error.code === "42501") throw fail(403);
    throw fail(503);
  }
}
module.exports = { validMode, saveWorkspaceMode };

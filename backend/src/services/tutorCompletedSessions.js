"use strict";

// Return null, not a misleading zero, when statistics cannot be loaded.
// The profile endpoints already enforce owner/public tutor access.
async function getCompletedSessionCount(database, tutorId) {
  try {
    const scope = new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin;
    const { rows } = await database.query(
      "SELECT public.tutor_completed_session_count($1::bigint,$2::text) AS count",
      [tutorId, scope]
    );
    const raw = rows[0]?.count;
    if (typeof raw !== "string" && typeof raw !== "number") return null;
    if (typeof raw === "string" && !/^\d+$/.test(raw)) return null;
    const count = Number(raw);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  } catch {
    console.warn("Tutor completed session count unavailable.");
    return null;
  }
}

module.exports = { getCompletedSessionCount };

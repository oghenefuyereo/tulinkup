"use strict";

function createStudentPresencePreferenceService({ database }) {
  function validateUserId(value) {
    const id = String(value ?? "");

    if (
      !/^[1-9]\d{0,18}$/.test(id) ||
      BigInt(id) > 9223372036854775807n
    ) {
      throw new TypeError("Invalid student ID.");
    }

    return id;
  }

  async function get(userId) {
    const id = validateUserId(userId);

    const { rows } = await database.query(
      `SELECT COALESCE(p.share_presence, FALSE) AS share_presence
       FROM public.users u
       LEFT JOIN public.student_presence_preferences p
         ON p.user_id = u.id
       WHERE u.id = $1
         AND u.role = 'student'
         AND u.account_status = 'active'`,
      [id]
    );

    return rows.length === 1
      ? { sharePresence: rows[0].share_presence === true }
      : null;
  }

  async function update(userId, sharePresence) {
    const id = validateUserId(userId);

    if (typeof sharePresence !== "boolean") {
      throw new TypeError("A boolean preference is required.");
    }

    const { rows } = await database.query(
      `INSERT INTO public.student_presence_preferences
         (user_id, share_presence, updated_at)
       SELECT id, $2, NOW()
       FROM public.users
       WHERE id = $1
         AND role = 'student'
         AND account_status = 'active'
       ON CONFLICT (user_id)
       DO UPDATE SET
         share_presence = EXCLUDED.share_presence,
         updated_at = NOW()
       RETURNING share_presence`,
      [id, sharePresence]
    );

    return rows.length === 1
      ? { sharePresence: rows[0].share_presence === true }
      : null;
  }

  return Object.freeze({ get, update });
}

module.exports = {
  createStudentPresencePreferenceService
};

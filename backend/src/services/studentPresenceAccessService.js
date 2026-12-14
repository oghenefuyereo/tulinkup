"use strict";

function validId(value) {
  return typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n;
}

function createStudentPresenceAccessService({ database }) {
  async function getAuthorizedStudent(viewer, conversationId) {
    if (
      viewer?.role !== "tutor" ||
      !validId(String(viewer.userId ?? "")) ||
      !validId(conversationId) ||
      !Number.isSafeInteger(viewer.sessionVersion) ||
      !Number.isSafeInteger(viewer.sessionExpires) ||
      viewer.sessionExpires <= Math.floor(Date.now() / 1000) ||
      typeof viewer.sessionDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(viewer.sessionDigest)
    ) {
      return null;
    }

    const { rows } = await database.query(
      `SELECT s.id AS student_id

       FROM public.conversations c

       JOIN public.users s
         ON s.id = c.student_id

       JOIN public.users t
         ON t.id = c.tutor_id

       JOIN public.tutor_profiles tp
         ON tp.user_id = t.id

       JOIN public.student_presence_preferences p
         ON p.user_id = s.id
         AND p.share_presence = TRUE

       WHERE c.id = $1
         AND c.tutor_id = $2

         AND t.role = 'tutor'
         AND t.account_status = 'active'
         AND t.session_version = $3
         AND tp.approval_status = 'approved'

         AND s.role = 'student'
         AND s.account_status = 'active'

         AND NOT EXISTS (
           SELECT 1
           FROM public.revoked_auth_sessions r
           WHERE r.session_digest = $4
         )

         AND EXISTS (
           SELECT 1
           FROM public.conversation_participants cp
           WHERE cp.conversation_id = c.id
             AND cp.user_id = t.id
         )

         AND EXISTS (
           SELECT 1
           FROM public.conversation_participants cp
           WHERE cp.conversation_id = c.id
             AND cp.user_id = s.id
         )

         AND EXISTS (
           SELECT 1
           FROM public.messages m
           WHERE m.conversation_id = c.id
             AND m.sender_id = s.id
         )

         AND NOT EXISTS (
           SELECT 1
           FROM public.user_blocks b
           WHERE
             (b.blocker_id = s.id AND b.blocked_id = t.id)
             OR
             (b.blocker_id = t.id AND b.blocked_id = s.id)
         )`,
      [
        conversationId,
        String(viewer.userId),
        viewer.sessionVersion,
        viewer.sessionDigest
      ]
    );

    if (
      rows.length !== 1 ||
      viewer.sessionExpires <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    const studentId = String(rows[0].student_id);

    return validId(studentId) ? studentId : null;
  }

  return Object.freeze({ getAuthorizedStudent });
}

module.exports = {
  createStudentPresenceAccessService
};

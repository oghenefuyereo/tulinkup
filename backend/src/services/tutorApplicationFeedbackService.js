"use strict";

const {
  withTutorVerificationTransaction
} = require("./tutorVerificationService");

async function getMyApplicationFeedback(
  tutorUserId,
  database
) {
  if (
    process.env.TUTOR_APPLICATION_SANDBOX_ENABLED
      !== "true"
  ) {
    throw Object.assign(
      new Error("Application feedback unavailable."),
      { statusCode: 503 }
    );
  }

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      const result = await client.query(
        `SELECT
           a.id::text AS application_id,
           a.revision,
           a.status,
           a.write_version,
           r.feedback,
           r.created_at
         FROM public.tutor_applications a
         JOIN public.tutor_application_information_requests r
           ON r.application_id = a.id
         WHERE a.tutor_user_id = $1
           AND a.environment = 'test'
           AND a.status = 'information_required'
           AND a.submitted_at IS NOT NULL
           AND a.revision = (
             SELECT MAX(latest.revision)
             FROM public.tutor_applications latest
             WHERE latest.tutor_user_id = $1
               AND latest.environment = 'test'
           )
         LIMIT 1`,
        [id]
      );

      return result.rows[0] || null;
    },
    database
  );
}

module.exports = {
  getMyApplicationFeedback,
};

"use strict";

const {
  verifyAdminActor
} = require("./adminPermissions");

// Load the database transaction service only when an
// authorized administrator operation actually requires it.
function withAdminTransaction(...args) {
  return require("./adminTransactionService")
    .withAdminTransaction(...args);
}

const statuses = [
  "pending",
  "approved",
  "declined",
  "withdrawn",
  "revoked"
];

const reasons = Object.freeze({
  approved: ["eligible"],
  declined: [
    "insufficient_information",
    "eligibility_not_met",
    "policy_violation"
  ],
  revoked: [
    "membership_inactive",
    "eligibility_not_met",
    "policy_violation"
  ]
});

function fault(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function requireActor(actor) {
  if (!actor || actor.role !== "admin" || !actor.userId) {
    throw fault("Administrator access required.", 403);
  }
}

function validateApplicationId(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw fault("Invalid volunteer application ID.");
  }

  return value.toLowerCase();
}

function validateReviewDecision(applicationId, input) {
  const id = validateApplicationId(applicationId);

  const fields = [
    "status",
    "expectedStatus",
    "reason"
  ];

  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every(field => Object.hasOwn(input, field))
  ) {
    throw fault("Invalid volunteer review request.");
  }

  const { status, expectedStatus, reason } = input;

  const validTransition =
    (
      expectedStatus === "pending" &&
      ["approved", "declined"].includes(status)
    ) ||
    (
      expectedStatus === "approved" &&
      status === "revoked"
    );

  if (
    !validTransition ||
    !reasons[status]?.includes(reason)
  ) {
    throw fault("Invalid volunteer review decision.");
  }

  return {
    applicationId: id,
    status,
    expectedStatus,
    reason
  };
}

async function listVolunteerApplications(
  actor,
  status = "pending",
  database
) {
  requireActor(actor);

  if (status !== "all" && !statuses.includes(status)) {
    throw fault("Invalid application status filter.");
  }

  return withAdminTransaction(
    actor.userId,
    async client => {
      await verifyAdminActor(client, actor, "users.read");
      await verifyAdminActor(client, actor, "tutors.read");

      const { rows } = await client.query(
        `SELECT
           a.application_id,
           public.institution_review_label($2,a.application_id) AS school_decision,
           a.user_id,
           a.institution_id,
           a.topic_type,
           a.topic_name,
           a.course_code,
           a.experience_summary,
           a.completed_course_confirmed,
           a.guidelines_version,
           a.guidelines_accepted_at,
           a.status,
           a.decision_reason,
           a.submitted_at,
           a.reviewed_at,
           u.full_name AS applicant_name,
           i.name AS institution_name,
           (
             u.role = 'student'
             AND u.account_status = 'active'
             AND m.status = 'active'
             AND m.affiliation_type = 'student'
             AND i.enabled = TRUE
           ) AS eligible_membership

         FROM public.campus_volunteer_applications a

         JOIN public.users u
           ON u.id = a.user_id

         JOIN public.campus_institutions i
           ON i.id = a.institution_id

         JOIN public.campus_memberships m
           ON m.user_id = a.user_id
           AND m.institution_id = a.institution_id

         WHERE ($1 = 'all' OR a.status = $1)

         ORDER BY a.submitted_at DESC,
                  a.application_id

         LIMIT 100`,
        [status,new URL(process.env.FRONTEND_URL||"http://localhost:3000").origin]
      );

      return rows.map(row => ({
        applicationId: row.application_id,
        userId: String(row.user_id),
        applicantName: row.applicant_name,
        schoolDecision: row.school_decision,
        institutionId: String(row.institution_id),
        institutionName: row.institution_name,
        topicType: row.topic_type,
        topicName: row.topic_name,
        courseCode: row.course_code,
        experienceSummary: row.experience_summary,
        completionConfirmed:
          row.completed_course_confirmed === true,
        guidelinesVersion: row.guidelines_version,
        guidelinesAcceptedAt: row.guidelines_accepted_at,
        eligibleMembership: row.eligible_membership === true,
        status: row.status,
        decisionReason: row.decision_reason,
        submittedAt: row.submitted_at,
        reviewedAt: row.reviewed_at
      }));
    },
    database
  );
}

async function reviewVolunteerApplication(
  actor,
  applicationId,
  input,
  database
) {
  requireActor(actor);

  const decision = validateReviewDecision(
    applicationId,
    input
  );

  return withAdminTransaction(
    actor.userId,
    async (client, adminId) => {
      await verifyAdminActor(
        client,
        actor,
        "tutors.approve"
      );

      const reference = await client.query(
        `SELECT user_id, institution_id
         FROM public.campus_volunteer_applications
         WHERE application_id = $1::uuid`,
        [decision.applicationId]
      );

      if (reference.rows.length !== 1) {
        throw fault("Volunteer application not found.", 404);
      }

      const applicant = reference.rows[0];

      // Lock the applicant before their membership/application.
      const account = await client.query(
        `SELECT id, role, account_status
         FROM public.users
         WHERE id = $1
         FOR SHARE`,
        [applicant.user_id]
      );

      const membership = await client.query(
        `SELECT
           m.status,
           m.affiliation_type,
           i.enabled
         FROM public.campus_memberships m
         JOIN public.campus_institutions i
           ON i.id = m.institution_id
         WHERE m.user_id = $1
           AND m.institution_id = $2
         FOR SHARE OF m`,
        [
          applicant.user_id,
          applicant.institution_id
        ]
      );

      const current = await client.query(
        `SELECT status
         FROM public.campus_volunteer_applications
         WHERE application_id = $1::uuid
         FOR UPDATE`,
        [decision.applicationId]
      );

      if (current.rows.length !== 1) {
        throw fault("Volunteer application not found.", 404);
      }

      if (
        current.rows[0].status !== decision.expectedStatus
      ) {
        throw fault(
          "Application status changed. Refresh and try again.",
          409
        );
      }

      if (decision.status === "approved") {
        const user = account.rows[0];
        const affiliation = membership.rows[0];

        if (
          user?.role !== "student" ||
          user?.account_status !== "active" ||
          affiliation?.status !== "active" ||
          affiliation?.affiliation_type !== "student" ||
          affiliation?.enabled !== true
        ) {
          throw fault(
            "An active verified student membership is required.",
            409
          );
        }
      }

      const result = await client.query(
        `UPDATE public.campus_volunteer_applications
         SET status = $2,
             reviewed_by = $3,
             decision_reason = $4
         WHERE application_id = $1::uuid
           AND status = $5
         RETURNING application_id,
                   status,
                   decision_reason,
                   reviewed_at`,
        [
          decision.applicationId,
          decision.status,
          adminId,
          decision.reason,
          decision.expectedStatus
        ]
      );

      if (result.rows.length !== 1) {
        throw fault(
          "The volunteer decision could not be applied.",
          409
        );
      }

      const row = result.rows[0];

      // The database trigger records the audit event atomically.
      return {
        applicationId: row.application_id,
        status: row.status,
        decisionReason: row.decision_reason,
        reviewedAt: row.reviewed_at
      };
    },
    database
  );
}

async function getVolunteerReviewHistory(
  actor,
  applicationId,
  database
) {
  requireActor(actor);

  const id = validateApplicationId(applicationId);

  return withAdminTransaction(
    actor.userId,
    async client => {
      await verifyAdminActor(client, actor, "tutors.read");
      await verifyAdminActor(client, actor, "audit.read");

      const { rows } = await client.query(
        `SELECT event_id,
                actor_id,
                actor_type,
                previous_status,
                new_status,
                reason_code,
                created_at
         FROM public.campus_volunteer_review_events
         WHERE application_id = $1::uuid
         ORDER BY created_at DESC, event_id DESC
         LIMIT 100`,
        [id]
      );

      return rows.map(row => ({
        eventId: String(row.event_id),
        actorId: String(row.actor_id),
        actorType: row.actor_type,
        previousStatus: row.previous_status,
        newStatus: row.new_status,
        reasonCode: row.reason_code,
        createdAt: row.created_at
      }));
    },
    database
  );
}

module.exports = {
  validateReviewDecision,
  listVolunteerApplications,
  reviewVolunteerApplication,
  getVolunteerReviewHistory
};

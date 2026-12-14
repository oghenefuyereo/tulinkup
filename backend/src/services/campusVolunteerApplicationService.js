"use strict";

const { randomUUID } = require("node:crypto");

const {
  validId
} = require("./campusDirectoryService");

const GUIDELINES_VERSION = "campus-volunteer-v1";

const VOLUNTEER_GUIDELINES = Object.freeze([
  "Provide independent volunteer tutoring free of charge. Do not request payments, tips or gifts.",
  "Participate voluntarily and only tutor subjects or courses you are qualified to support.",
  "Help students understand concepts without completing their graded assignments or assessments.",
  "Use original learning materials or materials you are authorized to share.",
  "Respect student privacy and TuLinkUp community guidelines.",
  "Do not claim institutional approval, employment or official volunteer-hour recognition unless expressly authorized.",
  "Make sure you are eligible to participate under applicable institutional policies and local requirements."
]);

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cleanText(value, min, max) {
  if (
    typeof value !== "string" ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) {
    throw fault("Invalid volunteer application information.");
  }

  const text = value.trim().replace(/\s+/g, " ");

  if (text.length < min || text.length > max) {
    throw fault("Invalid volunteer application information.");
  }

  return text;
}

function validateVolunteerApplication(input) {
  const fields = [
    "institutionId",
    "topicType",
    "topicName",
    "courseCode",
    "experienceSummary",
    "completedCourseConfirmed",
    "freeOfCharge",
    "guidelinesAccepted",
    "guidelinesVersion"
  ];

  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every(field => Object.hasOwn(input, field))
  ) {
    throw fault("Invalid volunteer application.");
  }

  const institutionId = validId(input.institutionId);

  if (!institutionId) {
    throw fault("Select your verified campus.");
  }

  if (!["course", "subject"].includes(input.topicType)) {
    throw fault("Select a course or subject.");
  }

  if (
    input.completedCourseConfirmed !== true ||
    input.freeOfCharge !== true ||
    input.guidelinesAccepted !== true ||
    input.guidelinesVersion !== GUIDELINES_VERSION
  ) {
    throw fault(
      "Confirm your eligibility and accept the volunteer guidelines."
    );
  }

  const courseCode =
    input.courseCode === null || input.courseCode === ""
      ? null
      : cleanText(input.courseCode, 1, 50).toUpperCase();

  if (input.topicType === "subject" && courseCode !== null) {
    throw fault("Course codes are only allowed for courses.");
  }

  return {
    institutionId,
    topicType: input.topicType,
    topicName: cleanText(input.topicName, 2, 200),
    courseCode,
    experienceSummary: cleanText(
      input.experienceSummary,
      20,
      1000
    ),
    guidelinesVersion: GUIDELINES_VERSION
  };
}

function mapApplication(row) {
  return {
    applicationId: row.application_id,
    institutionId: String(row.institution_id),
    institutionName: row.institution_name,
    topicType: row.topic_type,
    topicName: row.topic_name,
    courseCode: row.course_code,
    experienceSummary: row.experience_summary,
    status: row.status,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at
  };
}

function createCampusVolunteerApplicationService({ database }) {
  async function listApplications(userId) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const { rows } = await database.query(
      `SELECT
         a.application_id,
         a.institution_id,
         a.topic_type,
         a.topic_name,
         a.course_code,
         a.experience_summary,
         a.status,
         a.submitted_at,
         a.reviewed_at,
         i.name AS institution_name
       FROM public.campus_volunteer_applications a
       JOIN public.campus_institutions i
         ON i.id = a.institution_id
       WHERE a.user_id = $1
       ORDER BY a.submitted_at DESC
       LIMIT 100`,
      [user]
    );

    return rows.map(mapApplication);
  }

  async function submitApplication(userId, input) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const data = validateVolunteerApplication(input);

    const connection = await database.connect();

    try {
      await connection.query("BEGIN");

      const account = await connection.query(
        `SELECT id
         FROM public.users
         WHERE id = $1
           AND role = 'student'
           AND account_status = 'active'
         FOR UPDATE`,
        [user]
      );

      if (account.rows.length !== 1) {
        throw fault("Student account required.", 403);
      }

      const membership = await connection.query(
        `SELECT i.name AS institution_name
         FROM public.campus_memberships m
         JOIN public.campus_institutions i
           ON i.id = m.institution_id
         WHERE m.user_id = $1
           AND m.institution_id = $2
           AND m.status = 'active'
           AND m.affiliation_type = 'student'
           AND i.enabled = TRUE
         FOR SHARE OF m`,
        [user, data.institutionId]
      );

      if (membership.rows.length !== 1) {
        throw fault(
          "Verify your school email as a student before applying.",
          403
        );
      }

      const recent = await connection.query(
        `SELECT COUNT(*)::int AS count
         FROM public.campus_volunteer_applications
         WHERE user_id = $1
           AND submitted_at >= NOW() - INTERVAL '24 hours'`,
        [user]
      );

      if (recent.rows[0].count >= 5) {
        throw fault(
          "Daily volunteer application limit reached.",
          429
        );
      }

      const pending = await connection.query(
        `SELECT COUNT(*)::int AS count
         FROM public.campus_volunteer_applications
         WHERE user_id = $1
           AND status = 'pending'`,
        [user]
      );

      if (pending.rows[0].count >= 10) {
        throw fault(
          "You already have several pending volunteer applications.",
          429
        );
      }

      const result = await connection.query(
        `INSERT INTO public.campus_volunteer_applications (
           application_id,
           user_id,
           institution_id,
           topic_type,
           topic_name,
           course_code,
           experience_summary,
           completed_course_confirmed,
           free_of_charge,
           guidelines_version
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,TRUE,$8)
         RETURNING
           application_id,
           institution_id,
           topic_type,
           topic_name,
           course_code,
           experience_summary,
           status,
           submitted_at,
           reviewed_at`,
        [
          randomUUID(),
          user,
          data.institutionId,
          data.topicType,
          data.topicName,
          data.courseCode,
          data.experienceSummary,
          data.guidelinesVersion
        ]
      );

      await connection.query("COMMIT");

      return mapApplication({
        ...result.rows[0],
        institution_name:
          membership.rows[0].institution_name
      });
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => {});

      if (error.code === "23505") {
        throw fault(
          "You already have an active application for this topic.",
          409
        );
      }

      throw error;
    } finally {
      connection.release();
    }
  }

  async function withdrawApplication(userId, applicationId) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    if (
      typeof applicationId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)
    ) {
      throw fault("Invalid volunteer application.");
    }

    const { rows } = await database.query(
      `SELECT public.withdraw_campus_volunteer_application(
        $1::bigint,
        $2::uuid
      ) AS withdrawn`,
      [user, applicationId]
    );

    if (rows[0]?.withdrawn !== true) {
      throw fault(
        "This application cannot be withdrawn.",
        409
      );
    }

    return { withdrawn: true };
  }

  return Object.freeze({
    listApplications,
    submitApplication,
    withdrawApplication
  });
}

module.exports = {
  GUIDELINES_VERSION,
  VOLUNTEER_GUIDELINES,
  validateVolunteerApplication,
  createCampusVolunteerApplicationService
};

"use strict";

const { validId } = require("./campusDirectoryService");

const PAGE_SIZE = 20;

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function createCampusVolunteerDirectoryService({ database }) {
  async function listVolunteers(userId, input) {
    const viewerId = validId(userId);

    if (!viewerId) {
      throw fault("Student account required.", 403);
    }

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(key =>
        !["institutionId", "search", "page"].includes(key)
      )
    ) {
      throw fault("Invalid directory filters.");
    }

    const institutionId = validId(input.institutionId);

    if (!institutionId) {
      throw fault("Select your verified campus.");
    }

    const search = input.search === undefined
      ? ""
      : input.search;

    if (
      typeof search !== "string" ||
      search.length > 100 ||
      /[\x00-\x1f\x7f]/.test(search)
    ) {
      throw fault("Invalid volunteer search.");
    }

    const rawPage = input.page === undefined
      ? "1"
      : input.page;

    if (
      typeof rawPage !== "string" ||
      !/^[1-9][0-9]{0,3}$/.test(rawPage) ||
      Number(rawPage) > 1000
    ) {
      throw fault("Invalid page.");
    }

    const page = Number(rawPage);
    const trimmed = search.trim();

    const pattern = trimmed
      ? "%" + trimmed.replace(/[!%_]/g, ch => "!" + ch) + "%"
      : "";

    const { rows } = await database.query(
      `WITH campus AS (
         SELECT i.id, i.name
         FROM public.campus_memberships viewer
         JOIN public.campus_institutions i
           ON i.id = viewer.institution_id
         JOIN public.users account
           ON account.id = viewer.user_id
         WHERE viewer.user_id = $1
           AND viewer.institution_id = $2
           AND viewer.status = 'active'
           AND viewer.verified_at IS NOT NULL
           AND viewer.affiliation_type = 'student'
           AND account.role = 'student'
           AND account.account_status = 'active'
           AND i.enabled = TRUE
       ),
       volunteers AS (
         SELECT
           u.id AS volunteer_id,
           u.full_name,
           jsonb_agg(
             jsonb_build_object(
               'applicationId', a.application_id,
               'topicName', a.topic_name,
               'topicType', a.topic_type,
               'courseCode', a.course_code
             )
             ORDER BY a.topic_name, a.application_id
           ) AS topics
         FROM campus c
         JOIN public.campus_volunteer_applications a
           ON a.institution_id = c.id
         JOIN public.campus_memberships m
           ON m.user_id = a.user_id
           AND m.institution_id = c.id
         JOIN public.users u
           ON u.id = a.user_id
         WHERE a.status = 'approved'
           AND a.free_of_charge = TRUE
           AND m.status = 'active'
           AND m.verified_at IS NOT NULL
           AND m.affiliation_type = 'student'
           AND u.role = 'student'
           AND u.account_status = 'active'
         GROUP BY u.id, u.full_name
         HAVING $3 = '' OR bool_or(
           u.full_name ILIKE $3 ESCAPE '!'
           OR a.topic_name ILIKE $3 ESCAPE '!'
           OR COALESCE(a.course_code, '') ILIKE $3 ESCAPE '!'
         )
         ORDER BY lower(u.full_name), u.id
         LIMIT $4 OFFSET $5
       )
       SELECT
         c.name AS institution_name,
         v.volunteer_id,
         v.full_name,
         v.topics
       FROM campus c
       LEFT JOIN volunteers v ON TRUE
       ORDER BY lower(v.full_name), v.volunteer_id`,
      [
        viewerId,
        institutionId,
        pattern,
        PAGE_SIZE + 1,
        (page - 1) * PAGE_SIZE
      ]
    );

    if (rows.length === 0) {
      throw fault(
        "Verify your membership at this campus first.",
        403
      );
    }

    const matches = rows.filter(
      row => row.volunteer_id !== null
    );

    return {
      institutionId: String(institutionId),
      institutionName: rows[0].institution_name,
      page,
      hasMore: matches.length > PAGE_SIZE,
      volunteers: matches.slice(0, PAGE_SIZE).map(row => ({
        volunteerId: String(row.volunteer_id),
        fullName: row.full_name,
        isSelf: String(row.volunteer_id) === String(viewerId),
        topics: row.topics.map(topic => ({
          applicationId: topic.applicationId,
          topicName: topic.topicName,
          topicType: topic.topicType,
          courseCode: topic.courseCode
        })),
        freeOfCharge: true
      }))
    };
  }

  return { listVolunteers };
}

module.exports = {
  createCampusVolunteerDirectoryService
};

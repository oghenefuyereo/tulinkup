"use strict";

const { randomUUID } = require("node:crypto");

const {
  validId,
  normalizeSchoolEmail
} = require("./campusDirectoryService");

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cleanText(value, min, max) {
  if (
    typeof value !== "string" ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw fault("Invalid institution information.");
  }

  const text = value.trim().replace(/\s+/g, " ");

  if (text.length < min || text.length > max) {
    throw fault("Invalid institution information.");
  }

  return text;
}

function isDomain(value) {
  return (
    value.length <= 253 &&
    value.split(".").length >= 2 &&
    /\.[a-z]{2,63}$/.test(value) &&
    value.split(".").every(label =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
    )
  );
}

function normalizeInstitutionRequest(input) {
  const fields = [
    "institutionName",
    "institutionType",
    "countryCode",
    "officialWebsite",
    "schoolDomain",
    "programName"
  ];

  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== fields.length ||
    !fields.every(field => Object.hasOwn(input, field))
  ) {
    throw fault("Invalid institution request.");
  }

  const institutionName = cleanText(
    input.institutionName,
    2,
    180
  );

  const institutionType = input.institutionType;

  if (!["college", "university"].includes(institutionType)) {
    throw fault("Select college or university.");
  }

  const countryCode = cleanText(
    input.countryCode,
    2,
    2
  ).toUpperCase();

  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw fault("Enter a valid country code.");
  }

  const schoolDomain = cleanText(
    input.schoolDomain,
    4,
    254
  ).toLowerCase().replace(/^@/, "");

  if (!isDomain(schoolDomain)) {
    throw fault("Enter a valid institutional email domain.");
  }

  // Reuse the existing personal email domain protection.
  normalizeSchoolEmail(`campus-check@${schoolDomain}`);

  let website;

  try {
    website = new URL(
      cleanText(input.officialWebsite, 8, 2048)
    );
  } catch {
    throw fault("Enter the official school website.");
  }

  if (
    website.protocol !== "https:" ||
    website.username ||
    website.password ||
    website.port ||
    website.search ||
    website.hash ||
    !isDomain(website.hostname) ||
    website.href.length > 2048
  ) {
    throw fault("Enter a valid official HTTPS school website.");
  }

  const programName =
    input.programName === null || input.programName === ""
      ? null
      : cleanText(input.programName, 2, 150);

  // Websites are stored for review, not automatically fetched.
  return {
    institutionName,
    institutionType,
    countryCode,
    officialWebsite: website.href,
    schoolDomain,
    programName
  };
}

function mapRequest(row) {
  return {
    requestId: row.request_id,
    institutionName: row.institution_name,
    institutionType: row.institution_type,
    countryCode: row.country_code,
    schoolDomain: row.submitted_domain,
    programName: row.requested_program,
    status: row.status,
    approvedInstitutionId:
      row.approved_institution_id === null
        ? null
        : String(row.approved_institution_id),
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at
  };
}

function createCampusInstitutionRequestService({ database }) {
  async function listRequests(userId) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const { rows } = await database.query(
      `SELECT *
       FROM public.campus_institution_requests
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [user]
    );

    return rows.map(mapRequest);
  }

  async function submitRequest(userId, input) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const data = normalizeInstitutionRequest(input);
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

      const existing = await connection.query(
        `SELECT d.institution_id
         FROM public.campus_institution_domains d
         JOIN public.campus_institutions i
           ON i.id = d.institution_id
         WHERE d.domain = $1
           AND d.enabled = TRUE
           AND i.enabled = TRUE`,
        [data.schoolDomain]
      );

      if (existing.rows.length > 0) {
        throw fault(
          "This school email domain is already listed. Search for your institution.",
          409
        );
      }

      const pending = await connection.query(
        `SELECT request_id
         FROM public.campus_institution_requests
         WHERE user_id = $1
           AND submitted_domain = $2
           AND status = 'pending'`,
        [user, data.schoolDomain]
      );

      if (pending.rows.length > 0) {
        throw fault(
          "You already have a pending request for this institution.",
          409
        );
      }

      const recent = await connection.query(
        `SELECT COUNT(*)::int AS count
         FROM public.campus_institution_requests
         WHERE user_id = $1
           AND created_at >= NOW() - INTERVAL '24 hours'`,
        [user]
      );

      if (recent.rows[0].count >= 3) {
        throw fault(
          "You have reached your daily institution request limit.",
          429
        );
      }

      const result = await connection.query(
        `INSERT INTO public.campus_institution_requests (
           request_id,
           user_id,
           institution_name,
           institution_type,
           country_code,
           official_website,
           submitted_domain,
           requested_program
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING *`,
        [
          randomUUID(),
          user,
          data.institutionName,
          data.institutionType,
          data.countryCode,
          data.officialWebsite,
          data.schoolDomain,
          data.programName
        ]
      );

      await connection.query("COMMIT");

      return mapRequest(result.rows[0]);
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => {});

      if (error.code === "23505") {
        throw fault(
          "An institution request is already pending.",
          409
        );
      }

      throw error;
    } finally {
      connection.release();
    }
  }

  return Object.freeze({
    listRequests,
    submitRequest
  });
}

module.exports = {
  normalizeInstitutionRequest,
  createCampusInstitutionRequestService
};

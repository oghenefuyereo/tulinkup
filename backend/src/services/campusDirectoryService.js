"use strict";

const {
  normalizeEmail
} = require("../utils/accountEmailAddress");

const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.ca",
  "ymail.com",
  "rocketmail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.ca",
  "live.com",
  "live.ca",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
  "mail.com",
  "gmx.com"
]);

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validId(value) {
  if (
    !["string", "number"].includes(typeof value) ||
    (
      typeof value === "number" &&
      !Number.isSafeInteger(value)
    )
  ) {
    return null;
  }

  const id = String(value);

  return /^[1-9]\d{0,18}$/.test(id) &&
    BigInt(id) <= 9223372036854775807n
      ? id
      : null;
}

function normalizeSchoolEmail(value) {
  const email = normalizeEmail(value);

  if (!email) {
    throw fault("Enter a valid school email address.");
  }

  const [local, domain] = email.split("@");

  for (const personalDomain of PERSONAL_DOMAINS) {
    if (
      domain === personalDomain ||
      domain.endsWith("." + personalDomain)
    ) {
      throw fault(
        "Use your official school email. Personal emails are not accepted."
      );
    }
  }

  // Prevent tagged variants of the same mailbox from
  // being used to create multiple memberships.
  if (local.includes("+")) {
    throw fault("Use your original school email address.");
  }

  return {
    email,
    canonicalEmail: email.toLowerCase(),
    domain
  };
}

function createCampusDirectoryService({ database }) {
  async function listInstitutions(search = "") {
    if (
      typeof search !== "string" ||
      search.length > 150
    ) {
      throw fault("Invalid institution search.");
    }

    const { rows } = await database.query(
      `SELECT id, name, slug, country_code,
              institution_type
       FROM public.campus_institutions
       WHERE enabled = TRUE
         AND (
           $1 = ''
           OR position(lower($1) in lower(name)) > 0
         )
       ORDER BY name, id
       LIMIT 50`,
      [search.trim()]
    );

    return rows.map(row => ({
      id: String(row.id),
      name: row.name,
      slug: row.slug,
      countryCode: row.country_code,
      institutionType: row.institution_type
    }));
  }

  async function getInstitution(value) {
    const id = validId(value);

    if (!id) throw fault("Invalid institution.");

    const institution = await database.query(
      `SELECT id, name, slug, country_code,
              institution_type
       FROM public.campus_institutions
       WHERE id = $1
         AND enabled = TRUE`,
      [id]
    );

    if (institution.rows.length !== 1) {
      throw fault("Institution unavailable.", 404);
    }

    const [programs, domains] = await Promise.all([
      database.query(
        `SELECT id, name
         FROM public.campus_programs
         WHERE institution_id = $1
           AND enabled = TRUE
         ORDER BY name
         LIMIT 500`,
        [id]
      ),

      database.query(
        `SELECT domain
         FROM public.campus_institution_domains
         WHERE institution_id = $1
           AND enabled = TRUE
         ORDER BY domain`,
        [id]
      )
    ]);

    const row = institution.rows[0];

    return {
      id: String(row.id),
      name: row.name,
      slug: row.slug,
      countryCode: row.country_code,
      institutionType: row.institution_type,

      programs: programs.rows.map(program => ({
        id: String(program.id),
        name: program.name
      })),

      emailDomains: domains.rows.map(item => item.domain)
    };
  }

  async function validateMembershipCandidate(
    input,
    connection = database
  ) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input)
    ) {
      throw fault("Invalid membership information.");
    }

    const fields = [
      "institutionId",
      "programId",
      "affiliationType",
      "schoolEmail"
    ];

    if (
      Object.keys(input).length !== fields.length ||
      !fields.every(field => Object.hasOwn(input, field))
    ) {
      throw fault("Invalid membership information.");
    }

    const institutionId = validId(input.institutionId);

    const programId = input.programId === null
      ? null
      : validId(input.programId);

    if (
      !institutionId ||
      (input.programId !== null && !programId) ||
      !["student", "alumni"].includes(input.affiliationType)
    ) {
      throw fault("Select a valid institution and program.");
    }

    const address = normalizeSchoolEmail(input.schoolEmail);

    const { rows } = await connection.query(
      `SELECT i.name, d.domain
       FROM public.campus_institutions i
       JOIN public.campus_institution_domains d
         ON d.institution_id = i.id
       WHERE i.id = $1
         AND i.enabled = TRUE
         AND d.enabled = TRUE
         AND d.domain = $2
         AND (
           $3::bigint IS NULL
           OR EXISTS (
             SELECT 1
             FROM public.campus_programs p
             WHERE p.id = $3
               AND p.institution_id = i.id
               AND p.enabled = TRUE
           )
         )`,
      [institutionId, address.domain, programId]
    );

    if (rows.length !== 1) {
      throw fault(
        "Your school email must belong to the selected institution."
      );
    }

    return {
      institutionId,
      institutionName: rows[0].name,
      programId,
      affiliationType: input.affiliationType,
      ...address
    };
  }

  return Object.freeze({
    listInstitutions,
    getInstitution,
    validateMembershipCandidate
  });
}

module.exports = {
  validId,
  normalizeSchoolEmail,
  createCampusDirectoryService
};

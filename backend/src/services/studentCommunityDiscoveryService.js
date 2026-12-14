"use strict";

const {
  mapFollowState
} = require("./studentCommunityFollowService");

const filters = new Set([
  "all",
  "campus",
  "program",
  "alumni",
  "learners"
]);

function validId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    throw new TypeError("Invalid user ID.");
  }

  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    throw new TypeError("Invalid user ID.");
  }

  const id = String(value);

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid user ID.");
  }

  return id;
}

function parseFilters(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => !["filter", "q", "page"].includes(key)
    )
  ) {
    throw new TypeError("Invalid discovery filters.");
  }

  const filter = input.filter ?? "all";
  const q = input.q ?? "";
  const rawPage = input.page ?? "1";

  if (
    typeof filter !== "string" ||
    !filters.has(filter) ||
    typeof q !== "string" ||
    q.length > 100 ||
    typeof rawPage !== "string" ||
    !/^[1-9]\d{0,3}$/.test(rawPage) ||
    Number(rawPage) > 1000
  ) {
    throw new TypeError("Invalid discovery filters.");
  }

  return {
    filter,
    q: q.trim(),
    page: Number(rawPage)
  };
}

function mapAffiliation(value) {
  if (
    !value ||
    typeof value.institutionName !== "string" ||
    !["student", "alumni"].includes(value.affiliationType) ||
    (
      value.programName !== null &&
      typeof value.programName !== "string"
    )
  ) {
    throw new Error("Invalid affiliation response.");
  }

  return {
    institutionId: validId(value.institutionId),
    institutionName: value.institutionName,
    programName: value.programName,
    affiliationType: value.affiliationType
  };
}

function mapStudent(value) {
  if (
    !value ||
    typeof value.displayName !== "string" ||
    typeof value.privateAccount !== "boolean" ||
    typeof value.sameCampus !== "boolean" ||
    typeof value.sameProgram !== "boolean" ||
    typeof value.hasAlumniAffiliation !== "boolean" ||
    !Array.isArray(value.affiliations)
  ) {
    throw new Error("Invalid student discovery response.");
  }

  return {
    userId: validId(value.userId),
    displayName: value.displayName,
    privateAccount: value.privateAccount,
    sameCampus: value.sameCampus,
    sameProgram: value.sameProgram,
    hasAlumniAffiliation: value.hasAlumniAffiliation,
    affiliations: value.affiliations.map(mapAffiliation),
    ...mapFollowState(value)
  };
}

function createStudentCommunityDiscoveryService({
  database
}) {
  async function discover(userId, input = {}) {
    const actorId = validId(userId);
    const { filter, q, page } = parseFilters(input);

    const { rows } = await database.query(
      `SELECT public.community_discover_students_limited(
        $1::bigint,
        $2::text,
        $3::text,
        $4::integer
      ) AS discovery`,
      [actorId, filter, q, page]
    );

    const result = rows?.[0]?.discovery;

    if (
      !result ||
      !Array.isArray(result.students) ||
      result.students.length > 20 ||
      result.page !== page ||
      typeof result.hasMore !== "boolean"
    ) {
      throw new Error("Invalid discovery response.");
    }

    const students = result.students.map(mapStudent);

    if (students.some(student => student.userId === actorId)) {
      throw new Error("Unexpected self-discovery.");
    }

    return {
      students,
      page,
      hasMore: result.hasMore
    };
  }

  return Object.freeze({ discover });
}

module.exports = {
  parseFilters,
  createStudentCommunityDiscoveryService
};

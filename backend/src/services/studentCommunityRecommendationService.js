"use strict";

const {
  mapFollowState
} = require("./studentCommunityFollowService");

const reasons = new Set([
  "program_mate",
  "schoolmate",
  "alumni",
  "other_learner"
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

function mapAffiliation(value) {
  if (
    !value ||
    typeof value.institutionName !== "string" ||
    !["student", "alumni"].includes(
      value.affiliationType
    ) ||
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

function mapRecommendation(value) {
  if (
    !value ||
    typeof value.displayName !== "string" ||
    typeof value.privateAccount !== "boolean" ||
    typeof value.sameCampus !== "boolean" ||
    typeof value.sameProgram !== "boolean" ||
    typeof value.hasAlumniAffiliation !== "boolean" ||
    !Array.isArray(value.affiliations) ||
    !reasons.has(value.recommendationReason)
  ) {
    throw new Error("Invalid recommendation response.");
  }

  const followState = mapFollowState(value);

  if (
    followState.outgoingStatus !== "none" ||
    followState.canFollow !== true
  ) {
    throw new Error("Invalid recommendation eligibility.");
  }

  return {
    userId: validId(value.userId),
    displayName: value.displayName,
    privateAccount: value.privateAccount,
    sameCampus: value.sameCampus,
    sameProgram: value.sameProgram,
    hasAlumniAffiliation: value.hasAlumniAffiliation,
    recommendationReason: value.recommendationReason,
    affiliations: value.affiliations.map(mapAffiliation),
    ...followState
  };
}

function createStudentCommunityRecommendationService({
  database
}) {
  async function recommend(userId) {
    const actorId = validId(userId);

    const { rows } = await database.query(
      `SELECT public.community_recommend_students(
        $1::bigint
      ) AS recommendations`,
      [actorId]
    );

    const result = rows?.[0]?.recommendations;

    if (
      !result ||
      !Array.isArray(result.students) ||
      result.students.length > 3
    ) {
      throw new Error("Invalid recommendation response.");
    }

    const students = result.students.map(
      mapRecommendation
    );

    const seen = new Set();

    for (const student of students) {
      if (
        student.userId === actorId ||
        seen.has(student.userId)
      ) {
        throw new Error("Invalid recommendation identity.");
      }

      seen.add(student.userId);
    }

    return { students };
  }

  return Object.freeze({ recommend });
}

module.exports = {
  createStudentCommunityRecommendationService
};

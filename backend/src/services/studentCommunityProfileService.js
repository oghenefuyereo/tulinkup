"use strict";

const {
  mapFollowState
} = require("./studentCommunityFollowService");

function validId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    throw new TypeError("Invalid profile ID.");
  }

  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    throw new TypeError("Invalid profile ID.");
  }

  const id = String(value);

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid profile ID.");
  }

  return id;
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
    throw new Error("Invalid profile affiliation.");
  }

  return {
    institutionId: validId(value.institutionId),
    institutionName: value.institutionName,
    programName: value.programName,
    affiliationType: value.affiliationType
  };
}

function createStudentCommunityProfileService({ database }) {
  async function get(actor, target) {
    const actorId = validId(actor);
    const targetId = validId(target);

    if (actorId === targetId) {
      throw new TypeError("Use your own account profile.");
    }

    const { rows } = await database.query(
      `SELECT public.community_get_student_profile(
        $1::bigint,
        $2::bigint
      ) AS result`,
      [actorId, targetId]
    );

    const result = rows?.[0]?.result;

    if (result?.available === false) {
      return null;
    }

    const profile = result?.profile;

    if (
      result?.available !== true ||
      !profile ||
      profile.userId !== targetId ||
      typeof profile.displayName !== "string" ||
      !["student", "tutor"].includes(profile.role) ||
      typeof profile.privateAccount !== "boolean" ||
      typeof profile.canViewDetails !== "boolean" ||
      typeof profile.hasAcceptedRelationship !== "boolean" ||
      !Array.isArray(profile.affiliations)
    ) {
      throw new Error("Invalid Community profile.");
    }

    const state = mapFollowState(profile);

    const accepted =
      state.incomingStatus === "accepted" ||
      state.outgoingStatus === "accepted";

    if (profile.hasAcceptedRelationship !== accepted) {
      throw new Error("Invalid relationship eligibility.");
    }

    let details = null;
    let counts = null;

    if (profile.canViewDetails) {
      if (
        profile.privateAccount &&
        state.outgoingStatus !== "accepted"
      ) {
        throw new Error("Private profile access mismatch.");
      }

      if (
        typeof profile.details?.biography !== "string" ||
        typeof profile.details?.learningInterests !== "string" ||
        !Number.isSafeInteger(profile.counts?.followers) ||
        profile.counts.followers < 0 ||
        !Number.isSafeInteger(profile.counts?.following) ||
        profile.counts.following < 0
      ) {
        throw new Error("Invalid profile details.");
      }

      details = {
        biography: profile.details.biography,
        learningInterests: profile.details.learningInterests
      };

      counts = {
        followers: profile.counts.followers,
        following: profile.counts.following
      };
    } else if (
      profile.details !== null ||
      profile.counts !== null
    ) {
      throw new Error("Unexpected private profile details.");
    }

    return {
      userId: targetId,
      displayName: profile.displayName,
      role: profile.role,
      privateAccount: profile.privateAccount,
      canViewDetails: profile.canViewDetails,
      hasAcceptedRelationship: accepted,
      affiliations: profile.affiliations.map(mapAffiliation),
      details,
      counts,
      ...state
    };
  }

  return Object.freeze({ get });
}

module.exports = {
  createStudentCommunityProfileService
};

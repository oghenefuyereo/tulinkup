"use strict";

const listKinds = new Set([
  "requests",
  "sent",
  "followers",
  "following"
]);

const actions = new Set([
  "request",
  "cancel",
  "accept",
  "decline",
  "unfollow",
  "remove_follower"
]);

const activeStates = new Set([
  "none",
  "pending",
  "accepted"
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

function mapFollowState(value) {
  if (
    !value ||
    !activeStates.has(value.incomingStatus) ||
    !activeStates.has(value.outgoingStatus) ||
    typeof value.canFollow !== "boolean" ||
    typeof value.canAccept !== "boolean"
  ) {
    throw new Error("Invalid relationship state.");
  }

  if (
    (value.canFollow && value.outgoingStatus !== "none") ||
    (value.canAccept && value.incomingStatus !== "pending")
  ) {
    throw new Error("Inconsistent relationship state.");
  }

  return {
    incomingStatus: value.incomingStatus,
    outgoingStatus: value.outgoingStatus,
    canFollow: value.canFollow,
    canAccept: value.canAccept
  };
}

function parseListQuery(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      key => !["kind", "page"].includes(key)
    )
  ) {
    throw new TypeError("Invalid follow filters.");
  }

  const kind = input.kind ?? "requests";
  const rawPage = input.page ?? "1";

  if (
    !listKinds.has(kind) ||
    typeof rawPage !== "string" ||
    !/^[1-9]\d{0,3}$/.test(rawPage) ||
    Number(rawPage) > 1000
  ) {
    throw new TypeError("Invalid follow filters.");
  }

  return {
    kind,
    page: Number(rawPage)
  };
}

function parseAction(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 2 ||
    typeof input.otherUserId !== "string" ||
    !actions.has(input.action)
  ) {
    throw new TypeError("Invalid follow action.");
  }

  return {
    otherUserId: validId(input.otherUserId),
    action: input.action
  };
}

function createStudentCommunityFollowService({ database }) {
  async function list(actor, input = {}) {
    const userId = validId(actor);
    const { kind, page } = parseListQuery(input);

    const { rows } = await database.query(
      `SELECT public.community_list_follows(
        $1::bigint,
        $2::text,
        $3::integer
      ) AS result`,
      [userId, kind, page]
    );

    const result = rows?.[0]?.result;

    if (
      !result ||
      !Array.isArray(result.students) ||
      result.students.length > 20 ||
      result.page !== page ||
      typeof result.hasMore !== "boolean" ||
      !result.counts
    ) {
      throw new Error("Invalid follow list.");
    }

    const counts = {};

    for (const key of listKinds) {
      const value = result.counts[key];

      if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error("Invalid relationship count.");
      }

      counts[key] = value;
    }

    const students = result.students.map(student => {
      if (
        !student ||
        typeof student.displayName !== "string" ||
        !["student", "tutor"].includes(student.role) ||
        typeof student.privateAccount !== "boolean"
      ) {
        throw new Error("Invalid follow list student.");
      }

      const otherId = validId(student.userId);

      if (otherId === userId) {
        throw new Error("Invalid self relationship.");
      }

      return {
        userId: otherId,
        displayName: student.displayName,
        role: student.role,
        privateAccount: student.privateAccount,
        ...mapFollowState(student)
      };
    });

    return {
      students,
      counts,
      page,
      hasMore: result.hasMore
    };
  }

  async function act(actor, input) {
    const userId = validId(actor);
    const { otherUserId, action } = parseAction(input);

    if (userId === otherUserId) {
      throw new TypeError("Self-follow is not allowed.");
    }

    const { rows } = await database.query(
      `SELECT public.community_follow_action(
        $1::bigint,
        $2::bigint,
        $3::text
      ) AS result`,
      [userId, otherUserId, action]
    );

    const result = rows?.[0]?.result;

    const incoming = [
      "accept",
      "decline",
      "remove_follower"
    ].includes(action);

    const expectedStatuses = {
      request: ["pending", "accepted"],
      accept: ["accepted"],
      decline: ["declined"],
      cancel: ["cancelled"],
      unfollow: ["unfollowed"],
      remove_follower: ["unfollowed"]
    };

    if (
      !result ||
      result.followerId !== (
        incoming ? otherUserId : userId
      ) ||
      result.followedId !== (
        incoming ? userId : otherUserId
      ) ||
      !expectedStatuses[action].includes(result.status)
    ) {
      throw new Error("Invalid follow action result.");
    }

    return {
      followerId: result.followerId,
      followedId: result.followedId,
      status: result.status
    };
  }

  return Object.freeze({ list, act });
}

module.exports = {
  mapFollowState,
  parseListQuery,
  parseAction,
  createStudentCommunityFollowService
};

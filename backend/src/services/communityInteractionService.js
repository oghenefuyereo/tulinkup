"use strict";

const REACTIONS = Object.freeze([
  "like",
  "love",
  "well_done",
  "insightful",
  "celebrate",
  "thought_provoking"
]);

function validId(value) {
  if (
    typeof value !== "string" &&
    !Number.isSafeInteger(value)
  ) {
    throw new TypeError("Invalid identifier.");
  }

  const id = String(value);

  if (
    !/^[1-9][0-9]{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid identifier.");
  }

  return id;
}

function validateKeys(value, allowed) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      key => !allowed.includes(key)
    )
  ) {
    throw new TypeError("Invalid request.");
  }
}

function validateReaction(body) {
  validateKeys(body, ["reactionType"]);

  if (!REACTIONS.includes(body.reactionType)) {
    throw new TypeError("Invalid reaction.");
  }

  return body.reactionType;
}

function validateComment(body, allowParent = false) {
  validateKeys(
    body,
    allowParent
      ? ["content", "parentCommentId"]
      : ["content"]
  );

  if (
    typeof body.content !== "string" ||
    !body.content.trim() ||
    body.content.includes("\u0000") ||
    Array.from(body.content).length > 2000
  ) {
    throw new TypeError("Invalid comment.");
  }

  return {
    content: body.content.trim(),
    parentCommentId:
      allowParent && body.parentCommentId != null
        ? validId(body.parentCommentId)
        : null
  };
}

function validatePagination(query = {}) {
  validateKeys(query, [
    "limit",
    "parentCommentId",
    "beforeCreatedAt",
    "beforeId"
  ]);

  const rawLimit = query.limit ?? "20";

  if (
    typeof rawLimit !== "string" &&
    typeof rawLimit !== "number"
  ) {
    throw new TypeError("Invalid limit.");
  }

  if (!/^(?:[1-9]|1[0-9]|20)$/.test(String(rawLimit))) {
    throw new TypeError("Invalid limit.");
  }

  const beforeCreatedAt = query.beforeCreatedAt ?? null;
  const beforeId = query.beforeId ?? null;

  if (
    (beforeCreatedAt === null) !==
    (beforeId === null)
  ) {
    throw new TypeError("Incomplete cursor.");
  }

  if (
    beforeCreatedAt !== null &&
    (
      typeof beforeCreatedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(
        beforeCreatedAt
      ) ||
      !Number.isFinite(Date.parse(beforeCreatedAt))
    )
  ) {
    throw new TypeError("Invalid cursor timestamp.");
  }

  return {
    limit: Number(rawLimit),
    parentCommentId:
      query.parentCommentId == null
        ? null
        : validId(query.parentCommentId),
    beforeCreatedAt,
    beforeId:
      beforeId === null ? null : validId(beforeId)
  };
}

function createCommunityInteractionService({ database }) {
  if (!database || typeof database.query !== "function") {
    throw new TypeError("Database required.");
  }

  async function execute(sql, params) {
    const response = await database.query(sql, params);
    const result = response.rows?.[0]?.result;

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid interaction response.");
    }

    return result;
  }

  return {
    getSummary(actorId, postId) {
      return execute(
        `SELECT public.community_interactions_get_summary(
          $1::bigint, $2::bigint
        ) AS result`,
        [validId(actorId), validId(postId)]
      );
    },

    setReaction(actorId, postId, body) {
      return execute(
        `SELECT public.community_interactions_set_reaction(
          $1::bigint, $2::bigint, $3::text
        ) AS result`,
        [
          validId(actorId),
          validId(postId),
          validateReaction(body)
        ]
      );
    },

    removeReaction(actorId, postId) {
      return execute(
        `SELECT public.community_interactions_remove_reaction(
          $1::bigint, $2::bigint
        ) AS result`,
        [validId(actorId), validId(postId)]
      );
    },

    createComment(actorId, postId, body) {
      const comment = validateComment(body, true);

      return execute(
        `SELECT public.community_interactions_create_comment(
          $1::bigint, $2::bigint,
          $3::text, $4::bigint
        ) AS result`,
        [
          validId(actorId),
          validId(postId),
          comment.content,
          comment.parentCommentId
        ]
      );
    },

    listComments(actorId, postId, query) {
      const page = validatePagination(query);

      return execute(
        `SELECT public.community_interactions_list_comments(
          $1::bigint, $2::bigint,
          $3::bigint, $4::integer,
          $5::timestamptz, $6::bigint
        ) AS result`,
        [
          validId(actorId),
          validId(postId),
          page.parentCommentId,
          page.limit,
          page.beforeCreatedAt,
          page.beforeId
        ]
      );
    },

    updateComment(actorId, postId, commentId, body) {
      const comment = validateComment(body);

      return execute(
        `SELECT public.community_interactions_update_comment(
          $1::bigint, $2::bigint,
          $3::bigint, $4::text
        ) AS result`,
        [
          validId(actorId),
          validId(postId),
          validId(commentId),
          comment.content
        ]
      );
    },

    deleteComment(actorId, postId, commentId) {
      return execute(
        `SELECT public.community_interactions_delete_comment(
          $1::bigint, $2::bigint, $3::bigint
        ) AS result`,
        [
          validId(actorId),
          validId(postId),
          validId(commentId)
        ]
      );
    }
  };
}

module.exports = {
  REACTIONS,
  validId,
  validateReaction,
  validateComment,
  validatePagination,
  createCommunityInteractionService
};

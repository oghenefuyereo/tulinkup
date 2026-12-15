"use strict";

const {
  REACTIONS,
  validId,
  validateReaction,
  validateComment,
  validatePagination,
  createCommunityInteractionService
} = require("../services/communityInteractionService");

function requireResult(condition) {
  if (!condition) {
    throw new Error("Invalid interaction response.");
  }
}

function responseId(value) {
  try {
    return validId(value);
  } catch {
    throw new Error("Invalid response identifier.");
  }
}

function count(value) {
  requireResult(
    Number.isSafeInteger(value) && value >= 0
  );
  return value;
}

function timestamp(value) {
  requireResult(
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );

  return value;
}

function mapSummary(result, postId) {
  requireResult(
    result &&
    responseId(result.postId) === postId &&
    result.reactions &&
    typeof result.reactions === "object" &&
    !Array.isArray(result.reactions)
  );

  const reactions = {};

  for (const [type, value] of Object.entries(
    result.reactions
  )) {
    requireResult(REACTIONS.includes(type));
    reactions[type] = count(value);
  }

  const reactionCount = count(result.reactionCount);

  requireResult(
    Object.values(reactions).reduce(
      (sum, value) => sum + value, 0
    ) === reactionCount
  );

  requireResult(
    result.myReaction === null ||
    (
      REACTIONS.includes(result.myReaction) &&
      reactions[result.myReaction] > 0
    )
  );

  return {
    postId,
    reactionCount,
    reactions,
    myReaction: result.myReaction,
    commentCount: count(result.commentCount)
  };
}

function mapComments(result, postId, actorId, page) {
  requireResult(
    result &&
    responseId(result.postId) === postId &&
    Array.isArray(result.comments) &&
    result.comments.length <= page.limit &&
    typeof result.hasMore === "boolean"
  );

  const seen = new Set();

  const comments = result.comments.map(comment => {
    requireResult(
      comment &&
      typeof comment === "object" &&
      !Array.isArray(comment)
    );

    const commentId = responseId(comment.commentId);
    const authorId = responseId(comment.authorId);

    const parentCommentId =
      comment.parentCommentId === null
        ? null
        : responseId(comment.parentCommentId);

    requireResult(
      !seen.has(commentId) &&
      parentCommentId === page.parentCommentId &&
      typeof comment.authorName === "string" &&
      comment.authorName.trim().length > 0 &&
      typeof comment.content === "string" &&
      comment.content.trim().length > 0 &&
      Array.from(comment.content).length <= 2000
    );

    seen.add(commentId);

    return {
      commentId,
      authorId,
      authorName: comment.authorName,
      parentCommentId,
      content: comment.content,
      createdAt: timestamp(comment.createdAt),
      editedAt:
        comment.editedAt === null
          ? null
          : timestamp(comment.editedAt),
      isOwner: authorId === actorId,
      replyCount: count(comment.replyCount)
    };
  });

  let nextCursor = null;

  if (result.hasMore) {
    const last = comments[comments.length - 1];

    requireResult(
      last &&
      result.nextCursor &&
      result.nextCursor.commentId === last.commentId &&
      result.nextCursor.createdAt === last.createdAt
    );

    nextCursor = {
      commentId: last.commentId,
      createdAt: last.createdAt
    };
  } else {
    requireResult(result.nextCursor === null);
  }

  return {
    postId,
    comments,
    hasMore: result.hasMore,
    nextCursor
  };
}

function createCommunityInteractionController({
  service,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true" &&
    process.env.COMMUNITY_POSTS_ENABLED === "true" &&
    process.env.COMMUNITY_INTERACTIONS_ENABLED === "true"
}) {
  const limits = new Map();

  const maximums = {
    read: 120,
    reaction: 30,
    comment: 15
  };

  function allowRequest(actorId, action) {
    const window = Math.floor(Date.now() / 60000);
    const key = `${actorId}:${action}`;

    if (limits.size >= 10000) {
      for (const [id, entry] of limits) {
        if (entry.window !== window) {
          limits.delete(id);
        }
      }
    }

    let entry = limits.get(key);

    if (!entry || entry.window !== window) {
      if (!entry && limits.size >= 10000) {
        return false;
      }

      entry = { window, count: 0 };
      limits.set(key, entry);
    }

    if (entry.count >= maximums[action]) {
      return false;
    }

    entry.count += 1;

    return true;
  }

  function failure(res, status, message) {
    return res.status(status).json({
      success: false,
      message
    });
  }

  function rateLimited(res) {
    res.set("Retry-After", "60");

    return failure(
      res, 429, "Please try again later."
    );
  }

  function requireJson(req) {
    if (!req.is("application/json")) {
      throw new TypeError("JSON required.");
    }
  }

  function requireEmptyBody(req) {
    if (
      req.body !== undefined &&
      (
        !req.body ||
        typeof req.body !== "object" ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length > 0
      )
    ) {
      throw new TypeError("Unexpected body.");
    }
  }

  function handler(action, operation, allowQuery = false) {
    return async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      res.set("X-Content-Type-Options", "nosniff");

      if (!enabled()) {
        return failure(
          res, 404, "Community interactions unavailable."
        );
      }

      if (!req.user) {
        return failure(
          res, 401, "Authentication required."
        );
      }

      if (
        !["student", "tutor"].includes(req.user.role) ||
        req.user.verificationRequired
      ) {
        return failure(
          res, 403, "Community access denied."
        );
      }

      try {
        const actorId = validId(req.user.userId);

        if (!allowRequest(actorId, action)) {
          return rateLimited(res);
        }

        if (
          !allowQuery &&
          Object.keys(req.query || {}).length > 0
        ) {
          throw new TypeError("Unexpected parameters.");
        }

        const postId = validId(req.params.postId);

        return await operation(
          req, res, actorId, postId
        );

      } catch (error) {
        if (error.code === "P0429") {
          return rateLimited(res);
        }

        if (error.code === "P0404") {
          return failure(
            res, 404, "Interaction unavailable."
          );
        }

        if (error.code === "42501") {
          return failure(
            res, 403, "Community access denied."
          );
        }

        if (
          error instanceof TypeError ||
          ["22023", "22007", "22008", "22P02"]
            .includes(error.code)
        ) {
          return failure(
            res, 400, "Invalid interaction request."
          );
        }

        console.error(
          "Community interaction operation failed."
        );

        return failure(
          res, 503,
          "Community interactions temporarily unavailable."
        );
      }
    };
  }

  return {
    getSummary: handler(
      "read",
      async (req, res, actor, post) => {
        requireEmptyBody(req);

        const result = await service.getSummary(
          actor, post
        );

        return res.status(200).json({
          success: true,
          ...mapSummary(result, post)
        });
      }
    ),

    setReaction: handler(
      "reaction",
      async (req, res, actor, post) => {
        requireJson(req);

        const type = validateReaction(req.body);

        const result = await service.setReaction(
          actor, post, { reactionType: type }
        );

        const summary = mapSummary(result, post);

        requireResult(summary.myReaction === type);

        return res.status(200).json({
          success: true,
          ...summary
        });
      }
    ),

    removeReaction: handler(
      "reaction",
      async (req, res, actor, post) => {
        requireEmptyBody(req);

        const result = await service.removeReaction(
          actor, post
        );

        const summary = mapSummary(result, post);

        requireResult(summary.myReaction === null);

        return res.status(200).json({
          success: true,
          ...summary
        });
      }
    ),

    listComments: handler(
      "read",
      async (req, res, actor, post) => {
        requireEmptyBody(req);

        const page = validatePagination(req.query);

        const result = await service.listComments(
          actor, post, req.query
        );

        return res.status(200).json({
          success: true,
          ...mapComments(result, post, actor, page)
        });
      },
      true
    ),

    createComment: handler(
      "comment",
      async (req, res, actor, post) => {
        requireJson(req);

        const input = validateComment(req.body, true);

        const result = await service.createComment(
          actor, post, input
        );

        requireResult(
          result &&
          typeof result === "object" &&
          !Array.isArray(result) &&
          responseId(result.postId) === post &&
          result.parentCommentId === input.parentCommentId
        );

        return res.status(201).json({
          success: true,
          postId: post,
          commentId: responseId(result.commentId),
          parentCommentId: input.parentCommentId,
          createdAt: timestamp(result.createdAt),
          summary: mapSummary(result.summary, post)
        });
      }
    ),

    updateComment: handler(
      "comment",
      async (req, res, actor, post) => {
        requireJson(req);

        const id = validId(req.params.commentId);
        const input = validateComment(req.body);

        const result = await service.updateComment(
          actor, post, id, {
            content: input.content
          }
        );

        requireResult(
          result &&
          typeof result === "object" &&
          !Array.isArray(result) &&
          responseId(result.postId) === post &&
          responseId(result.commentId) === id
        );

        return res.status(200).json({
          success: true,
          postId: post,
          commentId: id,
          editedAt: timestamp(result.editedAt)
        });
      }
    ),

    deleteComment: handler(
      "comment",
      async (req, res, actor, post) => {
        requireEmptyBody(req);

        const id = validId(req.params.commentId);

        const result = await service.deleteComment(
          actor, post, id
        );

        requireResult(
          result &&
          typeof result === "object" &&
          !Array.isArray(result) &&
          responseId(result.postId) === post &&
          responseId(result.commentId) === id &&
          result.deleted === true
        );

        return res.status(200).json({
          success: true,
          postId: post,
          commentId: id,
          deleted: true,
          summary: mapSummary(result.summary, post)
        });
      }
    )
  };
}

let controller;

function getController() {
  if (!controller) {
    controller = createCommunityInteractionController({
      service: createCommunityInteractionService({
        database: require("../config/db")
      })
    });
  }

  return controller;
}

module.exports = {
  createCommunityInteractionController,
  mapSummary,
  mapComments
};

for (const method of [
  "getSummary",
  "setReaction",
  "removeReaction",
  "listComments",
  "createComment",
  "updateComment",
  "deleteComment"
]) {
  module.exports[method] = (req, res) =>
    getController()[method](req, res);
}

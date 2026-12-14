"use strict";

const {
  createCommunityPostService,
  validId
} = require("../services/communityPostService");

const VISIBILITIES = new Set([
  "community", "followers", "only_me"
]);

function timestamp(value) {
  if (
    typeof value !== "string" ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw new Error("Invalid database timestamp.");
  }

  return value;
}

function visibility(value) {
  if (!VISIBILITIES.has(value)) {
    throw new Error("Invalid database visibility.");
  }

  return value;
}

function mapPost(post, actorId) {
  if (
    !post ||
    post.postType !== "text" ||
    typeof post.authorName !== "string" ||
    typeof post.content !== "string" ||
    Array.from(post.content).length > 5000
  ) {
    throw new Error("Invalid database post.");
  }

  const authorId = validId(post.authorId);

  return {
    postId: validId(post.postId),
    authorId,
    authorName: post.authorName,
    postType: "text",
    content: post.content,
    visibility: visibility(post.visibility),
    createdAt: timestamp(post.createdAt),
    editedAt: post.editedAt === null
      ? null
      : timestamp(post.editedAt),
    isOwner: authorId === actorId
  };
}

function mapFeed(result, actorId) {
  if (
    !Array.isArray(result.posts) ||
    result.posts.length > 20 ||
    typeof result.hasMore !== "boolean"
  ) {
    throw new Error("Invalid database feed.");
  }

  const posts = result.posts.map(
    post => mapPost(post, actorId)
  );

  if (
    new Set(posts.map(post => post.postId)).size
      !== posts.length
  ) {
    throw new Error("Duplicate database posts.");
  }

  let nextCursor = null;

  if (result.hasMore) {
    const last = posts[posts.length - 1];

    if (
      !last ||
      !result.nextCursor ||
      result.nextCursor.postId !== last.postId ||
      result.nextCursor.createdAt !== last.createdAt
    ) {
      throw new Error("Invalid database cursor.");
    }

    nextCursor = {
      postId: last.postId,
      createdAt: last.createdAt
    };
  }

  return {
    posts,
    hasMore: result.hasMore,
    nextCursor
  };
}

function createCommunityPostController({
  service,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true" &&
    process.env.COMMUNITY_POSTS_ENABLED === "true"
}) {
  // Bounded, per-process request protection.
  const limits = new Map();
  const MAX_ENTRIES = 10000;

  function allowRequest(actorId, action) {
    const now = Date.now();
    const window = Math.floor(now / 60000);
    const key = `${actorId}:${action}`;
    const maximum = action === "read" ? 60 : 10;

    if (limits.size >= MAX_ENTRIES) {
      for (const [id, entry] of limits) {
        if (entry.window !== window) {
          limits.delete(id);
        }
      }
    }

    let entry = limits.get(key);

    if (!entry || entry.window !== window) {
      if (!entry && limits.size >= MAX_ENTRIES) {
        return false;
      }

      entry = { window, count: 0 };
      limits.set(key, entry);
    }

    if (entry.count >= maximum) {
      return false;
    }

    entry.count += 1;
    return true;
  }

  function handler(action, operation) {
    return async (req, res) => {
      res.set("Cache-Control", "private, no-store");

      if (!enabled()) {
        return res.status(404).json({
          success: false,
          message: "Community posts unavailable."
        });
      }

      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: "Authentication required."
        });
      }

      if (
        req.user.role !== "student" ||
        req.user.verificationRequired
      ) {
        return res.status(403).json({
          success: false,
          message: "Community access denied."
        });
      }

      try {
        const actorId = validId(req.user.userId);

        if (!allowRequest(actorId, action)) {
          res.set("Retry-After", "60");

          return res.status(429).json({
            success: false,
            message: "Please try again later."
          });
        }

        if (
          action === "write" &&
          Object.keys(req.query || {}).length
        ) {
          throw new TypeError("Unexpected parameters.");
        }

        return await operation(req, res, actorId);

      } catch (error) {
        if (error.code === "P0429") {
          res.set("Retry-After", "60");

          return res.status(429).json({
            success: false,
            message: "Please try again later."
          });
        }

        if (error.code === "42501") {
          return res.status(403).json({
            success: false,
            message: "Community access denied."
          });
        }

        if (
          error instanceof TypeError ||
          ["22023", "22007", "22008", "22P02"]
            .includes(error.code)
        ) {
          return res.status(400).json({
            success: false,
            message: "Invalid post request."
          });
        }

        console.error("Community post operation failed.");

        return res.status(503).json({
          success: false,
          message: "Community posts temporarily unavailable."
        });
      }
    };
  }

  function requireJson(req) {
    if (!req.is("application/json")) {
      throw new TypeError("JSON body required.");
    }
  }

  function unavailable(res) {
    return res.status(404).json({
      success: false,
      message: "Post unavailable."
    });
  }

  return {
    list: handler("read", async (req, res, actor) => {
      const result = await service.list(
        actor, req.query
      );

      return res.status(200).json({
        success: true,
        ...mapFeed(result, actor)
      });
    }),

    create: handler("write", async (req, res, actor) => {
      requireJson(req);

      const result = await service.create(
        actor, req.body
      );

      return res.status(201).json({
        success: true,
        postId: validId(result.postId),
        createdAt: timestamp(result.createdAt),
        visibility: visibility(result.visibility)
      });
    }),

    update: handler("write", async (req, res, actor) => {
      requireJson(req);

      const id = validId(req.params.postId);

      const result = await service.update(
        actor, id, req.body
      );

      if (result.available === false) {
        return unavailable(res);
      }

      if (
        result.available !== true ||
        result.postId !== id
      ) {
        throw new Error("Invalid update response.");
      }

      return res.status(200).json({
        success: true,
        postId: id,
        editedAt: timestamp(result.editedAt),
        visibility: visibility(result.visibility)
      });
    }),

    remove: handler("write", async (req, res, actor) => {
      if (
        req.body !== undefined &&
        (
          !req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body) ||
          Object.keys(req.body).length
        )
      ) {
        throw new TypeError("Unexpected request body.");
      }

      const id = validId(req.params.postId);

      const result = await service.remove(actor, id);

      if (result.available === false) {
        return unavailable(res);
      }

      if (
        result.available !== true ||
        result.deleted !== true ||
        result.postId !== id
      ) {
        throw new Error("Invalid deletion response.");
      }

      return res.status(200).json({
        success: true,
        postId: id,
        deleted: true
      });
    })
  };
}

let controller;

function getController() {
  if (!controller) {
    controller = createCommunityPostController({
      service: createCommunityPostService({
        database: require("../config/db")
      })
    });
  }

  return controller;
}

module.exports = {
  createCommunityPostController,
  mapFeed,
  listPosts: (req, res) =>
    getController().list(req, res),
  createPost: (req, res) =>
    getController().create(req, res),
  updatePost: (req, res) =>
    getController().update(req, res),
  deletePost: (req, res) =>
    getController().remove(req, res)
};

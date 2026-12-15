"use strict";

const {
  createCommunityPostService,
  validId,
  validateEducationalPost,
  validateEducationalPagination,
  validateResolution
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


function mapResolution(result) {
  if (
    !result ||
    !["open", "resolved"].includes(result.questionStatus)
  ) {
    throw new Error("Invalid database resolution.");
  }

  const acceptedAnswerId =
    result.acceptedAnswerId === null
      ? null
      : validId(result.acceptedAnswerId);

  const resolvedAt =
    result.resolvedAt === null
      ? null
      : timestamp(result.resolvedAt);

  if (
    (
      result.questionStatus === "open" &&
      (
        acceptedAnswerId !== null ||
        resolvedAt !== null
      )
    ) ||
    (
      result.questionStatus === "resolved" &&
      resolvedAt === null
    )
  ) {
    throw new Error("Invalid question state.");
  }

  return {
    questionStatus: result.questionStatus,
    acceptedAnswerId,
    resolvedAt
  };
}

function mapEducationalPost(post, actorId) {
  if (
    !post ||
    !["text", "question", "resource"].includes(post.postType)
  ) {
    throw new Error("Invalid educational post.");
  }

  let fields;

  try {
    fields = validateEducationalPost({
      postType: post.postType,
      content: post.content,
      visibility: post.visibility,
      title: post.title,
      subject: post.subject,
      resourceUrl: post.resourceUrl
    });
  } catch {
    throw new Error("Invalid database educational fields.");
  }

  const base = mapPost(
    { ...post, postType: "text" },
    actorId
  );

  let resolution = {
    questionStatus: null,
    acceptedAnswerId: null,
    resolvedAt: null
  };

  if (post.postType === "question") {
    resolution = mapResolution(post);
  } else if (
    post.questionStatus !== null ||
    post.acceptedAnswerId !== null ||
    post.resolvedAt !== null
  ) {
    throw new Error("Unexpected question fields.");
  }

  return {
    ...base,
    postType: fields.postType,
    title: fields.title,
    subject: fields.subject,
    resourceUrl: fields.resourceUrl,
    ...resolution
  };
}

function mapEducationalFeed(result, actorId, page) {
  if (
    !result ||
    !Array.isArray(result.posts) ||
    result.posts.length > page.limit
  ) {
    throw new Error("Invalid educational feed.");
  }

  const posts = result.posts.map(
    post => mapEducationalPost(post, actorId)
  );

  if (
    posts.some(post =>
      (
        page.postType !== null &&
        post.postType !== page.postType
      ) ||
      (
        page.authorId !== null &&
        post.authorId !== page.authorId
      )
    )
  ) {
    throw new Error("Unexpected educational feed content.");
  }

  const base = mapFeed({
    posts: posts.map(post => ({
      ...post,
      postType: "text"
    })),
    hasMore: result.hasMore,
    nextCursor: result.nextCursor
  }, actorId);

  return {
    ...base,
    posts
  };
}

function createCommunityPostController({
  service,
  enabled = () =>
    process.env.STUDENT_COMMUNITY_ENABLED === "true" &&
    process.env.COMMUNITY_POSTS_ENABLED === "true",
  educationalEnabled = () =>
    process.env.COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true" &&
    process.env.COMMUNITY_INTERACTIONS_ENABLED === "true"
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

  function handler(action, operation, educational = false) {
    return async (req, res) => {
      res.set("Cache-Control", "private, no-store");

      if (!enabled() || (educational && !educationalEnabled())) {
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
        !["student", "tutor"].includes(req.user.role) ||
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
        if (error.code === "P0404") {
          return unavailable(res);
        }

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

        console.error("Community post operation failed.", {
          name: error?.name,
          code: error?.code,
          message: String(error?.message || "Unknown error").slice(0, 500)
        });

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
    count: handler("read", async (req, res, actor) => {
      const query = req.query || {};

      if (Object.keys(query).some(key => key !== "authorId")) {
        throw new TypeError("Unexpected parameters.");
      }

      const author = query.authorId == null
        ? actor
        : validId(query.authorId);

      const educational = educationalEnabled();
      const video =
        educational &&
        process.env.COMMUNITY_VIDEOS_ENABLED === "true";

      const result = await service.count(
        actor,
        author,
        educational,
        video
      );

      if (
        !result ||
        !Number.isSafeInteger(result.count) ||
        result.count < 0
      ) {
        throw new Error("Invalid post count.");
      }

      return res.status(200).json({
        success: true,
        count: result.count
      });
    }),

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


    listEducational: handler(
      "read",
      async (req, res, actor) => {
        const page = validateEducationalPagination(req.query);

        const result = await service.listEducational(
          actor, req.query
        );

        return res.status(200).json({
          success: true,
          ...mapEducationalFeed(result, actor, page)
        });
      },
      true
    ),

    createEducational: handler(
      "write",
      async (req, res, actor) => {
        requireJson(req);

        const input = validateEducationalPost(req.body);

        const result = await service.createEducational(
          actor, input
        );

        if (
          !result ||
          result.visibility !== input.visibility
        ) {
          throw new Error("Invalid creation response.");
        }

        return res.status(201).json({
          success: true,
          postId: validId(result.postId),
          createdAt: timestamp(result.createdAt),
          visibility: visibility(result.visibility)
        });
      },
      true
    ),

    updateEducational: handler(
      "write",
      async (req, res, actor) => {
        requireJson(req);

        const id = validId(req.params.postId);
        const input = validateEducationalPost(req.body);

        const result = await service.updateEducational(
          actor, id, input
        );

        if (result?.available === false) {
          return unavailable(res);
        }

        if (
          !result ||
          result.available !== true ||
          result.postId !== id ||
          result.visibility !== input.visibility
        ) {
          throw new Error("Invalid update response.");
        }

        return res.status(200).json({
          success: true,
          postId: id,
          editedAt: timestamp(result.editedAt),
          visibility: visibility(result.visibility)
        });
      },
      true
    ),

    setResolution: handler(
      "write",
      async (req, res, actor) => {
        requireJson(req);

        const id = validId(req.params.postId);
        const input = validateResolution(req.body);

        const result = await service.setResolution(
          actor, id, input
        );

        if (
          !result ||
          result.postId !== id ||
          result.questionStatus !== input.questionStatus
        ) {
          throw new Error("Invalid resolution response.");
        }

        const resolution = mapResolution(result);

        if (
          resolution.acceptedAnswerId !== null &&
          resolution.acceptedAnswerId !== input.acceptedAnswerId
        ) {
          throw new Error("Unexpected accepted answer.");
        }

        return res.status(200).json({
          success: true,
          postId: id,
          ...resolution
        });
      },
      true
    ),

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
  mapEducationalFeed,
  listEducationalPosts: (req, res) =>
    getController().listEducational(req, res),
  createEducationalPost: (req, res) =>
    getController().createEducational(req, res),
  updateEducationalPost: (req, res) =>
    getController().updateEducational(req, res),
  setQuestionResolution: (req, res) =>
    getController().setResolution(req, res),
  countPosts: (req, res) =>
    getController().count(req, res),
  listPosts: (req, res) =>
    getController().list(req, res),
  createPost: (req, res) =>
    getController().create(req, res),
  updatePost: (req, res) =>
    getController().update(req, res),
  deletePost: (req, res) =>
    getController().remove(req, res)
};

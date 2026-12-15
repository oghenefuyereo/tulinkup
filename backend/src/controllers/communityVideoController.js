"use strict";

const {
  validId,
  validatePost
} = require("../services/communityPostService");

const {
  validateVideoId,
  createCommunityVideoService
} = require("../services/communityVideoService");

const {
  createMuxVideoService
} = require("../services/muxVideoService");

const {
  createCommunityVideoWorkflow,
  VideoUploadError
} = require("../services/communityVideoWorkflow");

const VISIBILITIES = new Set([
  "community",
  "followers",
  "only_me"
]);

const STATUSES = new Set([
  "reserved",
  "uploading",
  "processing",
  "ready",
  "failed",
  "expired",
  "deleted"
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

function nullableTimestamp(value) {
  return value === null ? null : timestamp(value);
}

function databaseVisibility(value) {
  if (!VISIBILITIES.has(value)) {
    throw new Error("Invalid database visibility.");
  }

  return value;
}

function mapVideoMetadata(video) {
  if (
    !video ||
    typeof video.durationSeconds !== "number" ||
    !Number.isFinite(video.durationSeconds) ||
    video.durationSeconds <= 0 ||
    video.durationSeconds > 180 ||
    !Number.isInteger(video.width) ||
    !Number.isInteger(video.height) ||
    Math.min(video.width, video.height) < 1 ||
    Math.min(video.width, video.height) > 720 ||
    Math.max(video.width, video.height) > 1280
  ) {
    throw new Error("Invalid video metadata.");
  }

  return {
    videoId: validateVideoId(video.videoId),
    durationSeconds: video.durationSeconds,
    width: video.width,
    height: video.height
  };
}

function mapStatus(result, videoId) {
  if (
    !result ||
    result.videoId !== videoId ||
    !STATUSES.has(result.status)
  ) {
    throw new Error("Invalid video status.");
  }

  if (result.status === "ready") {
    mapVideoMetadata(result);
  }

  if (
    result.failureCode !== null &&
    (
      typeof result.failureCode !== "string" ||
      !/^[a-z0-9_]{1,100}$/.test(result.failureCode)
    )
  ) {
    throw new Error("Invalid video failure code.");
  }

  return {
    videoId,
    status: result.status,

    postId:
      result.postId === null
        ? null
        : validId(result.postId),

    durationSeconds: result.durationSeconds,
    width: result.width,
    height: result.height,
    failureCode: result.failureCode,
    createdAt: timestamp(result.createdAt),
    expiresAt: timestamp(result.expiresAt),
    readyAt: nullableTimestamp(result.readyAt)
  };
}

function mapFeed(result, actorId) {
  if (
    !result ||
    !Array.isArray(result.posts) ||
    result.posts.length > 20 ||
    typeof result.hasMore !== "boolean"
  ) {
    throw new Error("Invalid video feed.");
  }

  const posts = result.posts.map(post => {
    if (
      !post ||
      post.postType !== "video" ||
      typeof post.authorName !== "string" ||
      typeof post.content !== "string" ||
      Array.from(post.content).length > 5000
    ) {
      throw new Error("Invalid video post.");
    }

    const authorId = validId(post.authorId);

    return {
      postId: validId(post.postId),
      authorId,
      authorName: post.authorName,
      postType: "video",
      content: post.content,
      visibility: databaseVisibility(post.visibility),
      createdAt: timestamp(post.createdAt),
      editedAt: nullableTimestamp(post.editedAt),
      isOwner: authorId === actorId,
      video: mapVideoMetadata(post.video)
    };
  });

  if (
    new Set(posts.map(post => post.postId)).size !==
    posts.length
  ) {
    throw new Error("Duplicate video posts.");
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
      throw new Error("Invalid video feed cursor.");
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

function isEnabled() {
  return [
    "STUDENT_COMMUNITY_ENABLED",
    "COMMUNITY_POSTS_ENABLED",
    "COMMUNITY_INTERACTIONS_ENABLED",
    "COMMUNITY_EDUCATIONAL_CONTENT_ENABLED",
    "COMMUNITY_VIDEOS_ENABLED"
  ].every(name => process.env[name] === "true");
}

function createCommunityVideoController({
  getServices,
  enabled = isEnabled,
  now = Date.now
}) {
  const limits = new Map();
  const MAX_ENTRIES = 10000;

  function allowRequest(actorId, action) {
    const window = Math.floor(now() / 60000);
    const key = `${actorId}:${action}`;

    const maximum =
      action === "upload" ? 5 :
      action === "write" ? 10 :
      action === "playback" ? 30 : 60;

    if (limits.size >= MAX_ENTRIES) {
      for (const [id, record] of limits) {
        if (record.window !== window) {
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

    entry.count++;
    return true;
  }

  function fail(res, status, message) {
    return res.status(status).json({
      success: false,
      message
    });
  }

  function unavailable(res) {
    return fail(res, 404, "Video unavailable.");
  }

  function handler(action, operation, allowQuery = false) {
    return async (req, res) => {
      res.set("Cache-Control", "private, no-store");

      if (!enabled()) {
        return unavailable(res);
      }

      if (!req.user) {
        return fail(
          res,
          401,
          "Authentication required."
        );
      }

      if (
        !["student", "tutor"].includes(req.user.role) ||
        req.user.verificationRequired
      ) {
        return fail(
          res,
          403,
          "Community access denied."
        );
      }

      try {
        const actorId = validId(req.user.userId);

        if (!allowRequest(actorId, action)) {
          res.set("Retry-After", "60");

          return fail(
            res,
            429,
            "Please try again later."
          );
        }

        if (
          !allowQuery &&
          Object.keys(req.query || {}).length
        ) {
          throw new TypeError("Unexpected parameters.");
        }

        if (
          ["write", "upload"].includes(action) &&
          !req.is("application/json")
        ) {
          throw new TypeError("JSON body required.");
        }

        const services = getServices();

        return await operation(
          req,
          res,
          actorId,
          services
        );

      } catch (error) {
        if (error.code === "P0404") {
          return unavailable(res);
        }

        if (error.code === "P0429") {
          return fail(
            res,
            429,
            "Video upload or request limit reached."
          );
        }

        if (error.code === "42501") {
          return fail(
            res,
            403,
            "Community access denied."
          );
        }

        if (
          error instanceof TypeError ||
          ["22023", "22007", "22008", "22P02"]
            .includes(error.code)
        ) {
          return fail(
            res,
            400,
            "Invalid video request."
          );
        }

        if (error instanceof VideoUploadError) {
          return fail(
            res,
            503,
            "Unable to initialize video upload."
          );
        }

        console.error("Community video operation failed.", {
          name: error?.name,
          code: error?.code,
          message: String(error?.message || "Unknown error").slice(0, 500)
        });

        return fail(
          res,
          503,
          "Video service temporarily unavailable."
        );
      }
    };
  }

  return {
    createUpload: handler(
      "upload",
      async (req, res, actor, { workflow }) => {
        const result = await workflow.createUpload(
          actor,
          req.body
        );

        return res.status(201).json({
          success: true,
          ...result
        });
      }
    ),

    getStatus: handler(
      "read",
      async (req, res, actor, { videos }) => {
        const videoId = validateVideoId(
          req.params.videoId
        );

        const result = await videos.getStatus(
          actor,
          videoId
        );

        if (!result || result.available === false) {
          return unavailable(res);
        }

        return res.status(200).json({
          success: true,
          ...mapStatus(result, videoId)
        });
      }
    ),

    publish: handler(
      "write",
      async (req, res, actor, { videos }) => {
        const videoId = validateVideoId(
          req.params.videoId
        );

        const input = validatePost(req.body);

        const result = await videos.publish(
          actor,
          videoId,
          input
        );

        if (
          !result ||
          result.videoId !== videoId ||
          result.postType !== "video" ||
          result.visibility !== input.visibility
        ) {
          throw new Error("Invalid video publication.");
        }

        return res.status(201).json({
          success: true,
          postId: validId(result.postId),
          videoId,
          postType: "video",
          visibility: result.visibility,
          createdAt: timestamp(result.createdAt)
        });
      }
    ),

    list: handler(
      "read",
      async (req, res, actor, { videos }) => {
        const result = await videos.list(
          actor,
          req.query
        );

        return res.status(200).json({
          success: true,
          ...mapFeed(result, actor)
        });
      },
      true
    ),

    update: handler(
      "write",
      async (req, res, actor, { videos }) => {
        const postId = validId(req.params.postId);
        const input = validatePost(req.body);

        const result = await videos.update(
          actor,
          postId,
          input
        );

        if (result?.available === false) {
          return unavailable(res);
        }

        if (
          !result ||
          result.available !== true ||
          result.postId !== postId ||
          result.visibility !== input.visibility
        ) {
          throw new Error("Invalid video update.");
        }

        return res.status(200).json({
          success: true,
          postId,
          editedAt: timestamp(result.editedAt),
          visibility: result.visibility
        });
      }
    ),

    playback: handler(
      "playback",
      async (req, res, actor, { workflow }) => {
        const result = await workflow.createPlayback(
          actor,
          req.params.postId
        );

        if (!result) {
          return unavailable(res);
        }

        return res.status(200).json({
          success: true,
          ...result
        });
      }
    )
  };
}

let services;

function getProductionServices() {
  if (!services) {
    const videos = createCommunityVideoService({
      database: require("../config/db")
    });

    const provider = createMuxVideoService();

    const workflow = createCommunityVideoWorkflow({
      videos,
      provider
    });

    services = { videos, workflow };
  }

  return services;
}

const controller = createCommunityVideoController({
  getServices: getProductionServices
});

module.exports = {
  createCommunityVideoController,
  ...controller
};

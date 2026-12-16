"use strict";

const { validId } = require("./communityPostService");

const POST_TYPES = new Set([
  "text",
  "question",
  "resource",
  "video"
]);

function getSavedPostFeatures(env = process.env) {
  const enabled =
    env.STUDENT_COMMUNITY_ENABLED === "true" &&
    env.COMMUNITY_POSTS_ENABLED === "true" &&
    env.COMMUNITY_SAVED_POSTS_ENABLED === "true";

  const educational =
    enabled &&
    env.COMMUNITY_EDUCATIONAL_CONTENT_ENABLED === "true" &&
    env.COMMUNITY_INTERACTIONS_ENABLED === "true";

  const videos =
    educational &&
    env.COMMUNITY_VIDEOS_ENABLED === "true";

  const allowedTypes = [];

  if (enabled) {
    allowedTypes.push("text");
  }

  if (educational) {
    allowedTypes.push("question", "resource");
  }

  if (videos) {
    allowedTypes.push("video");
  }

  return {
    enabled,
    educational,
    videos,
    allowedTypes
  };
}

function requireSavedPostFeatures(env = process.env) {
  const features = getSavedPostFeatures(env);

  if (
    !features.enabled ||
    features.allowedTypes.length !== POST_TYPES.size
  ) {
    const error = new Error("Saved posts unavailable.");
    error.code = "SAVED_POSTS_DISABLED";
    throw error;
  }

  return features;
}

function validateTimestamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw new TypeError("Invalid saved date.");
  }

  return value;
}

function validatePagination(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new TypeError("Invalid pagination.");
  }

  const allowed = new Set([
    "limit",
    "beforeSavedAt",
    "beforeId",
    "postType"
  ]);

  if (Object.keys(input).some(key => !allowed.has(key))) {
    throw new TypeError("Unexpected pagination parameter.");
  }

  const rawLimit = input.limit ?? 20;

  if (
    !["string", "number"].includes(typeof rawLimit) ||
    !/^\d{1,2}$/.test(String(rawLimit))
  ) {
    throw new TypeError("Invalid page limit.");
  }

  const limit = Number(rawLimit);

  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new TypeError("Invalid page limit.");
  }

  const postType = input.postType ?? null;

  if (postType !== null && !POST_TYPES.has(postType)) {
    throw new TypeError("Invalid content filter.");
  }

  const beforeSavedAt = input.beforeSavedAt ?? null;
  const beforeId = input.beforeId ?? null;

  if ((beforeSavedAt === null) !== (beforeId === null)) {
    throw new TypeError("Incomplete pagination cursor.");
  }

  return {
    limit,
    beforeSavedAt:
      beforeSavedAt === null
        ? null
        : validateTimestamp(beforeSavedAt),
    beforeId:
      beforeId === null
        ? null
        : validId(beforeId),
    postType
  };
}

function validateSaveState(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, "saved") ||
    typeof input.saved !== "boolean"
  ) {
    throw new TypeError("Invalid bookmark request.");
  }

  return input.saved;
}

function validateBatch(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, "postIds") ||
    !Array.isArray(input.postIds) ||
    input.postIds.length < 1 ||
    input.postIds.length > 50
  ) {
    throw new TypeError("Invalid bookmark identifiers.");
  }

  return [...new Set(input.postIds.map(id => validId(id)))];
}

function invalidResponse() {
  throw new Error("Invalid saved posts database response.");
}

function responseObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalidResponse();
  }

  return value;
}

function responseId(value) {
  try {
    if (typeof value !== "string") {
      invalidResponse();
    }

    return validId(value);
  } catch {
    invalidResponse();
  }
}

function responseDate(value) {
  try {
    return validateTimestamp(value);
  } catch {
    invalidResponse();
  }
}

function responseText(value, nullable = false) {
  if (nullable && value === null) {
    return null;
  }

  if (typeof value !== "string") {
    invalidResponse();
  }

  return value;
}

function mapSavedPost(post, actorId) {
  responseObject(post);

  const postId = responseId(post.postId);
  const authorId = responseId(post.authorId);

  if (
    !POST_TYPES.has(post.postType) ||
    !["community", "followers", "only_me"].includes(
      post.visibility
    ) ||
    post.saved !== true
  ) {
    invalidResponse();
  }

  const result = {
    postId,
    authorId,
    authorName: responseText(post.authorName),
    postType: post.postType,
    content: responseText(post.content),
    visibility: post.visibility,
    createdAt: responseDate(post.createdAt),
    editedAt: post.editedAt === null
      ? null
      : responseDate(post.editedAt),
    savedAt: responseDate(post.savedAt),
    saved: true,
    isOwner: authorId === actorId
  };

  if (
    post.postType === "question" ||
    post.postType === "resource"
  ) {
    result.title = responseText(post.title, true);
    result.subject = responseText(post.subject, true);
  }

  if (post.postType === "question") {
    if (!["open", "resolved"].includes(post.questionStatus)) {
      invalidResponse();
    }

    result.questionStatus = post.questionStatus;

    result.resolvedAt = post.resolvedAt === null
      ? null
      : responseDate(post.resolvedAt);

    result.acceptedAnswerId = post.acceptedAnswerId === null
      ? null
      : responseId(post.acceptedAnswerId);
  }

  if (post.postType === "resource") {
    result.resourceUrl = responseText(
      post.resourceUrl,
      true
    );

    if (result.resourceUrl !== null) {
      let url;

      try {
        url = new URL(result.resourceUrl);
      } catch {
        invalidResponse();
      }

      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      ) {
        invalidResponse();
      }
    }
  }

  if (post.postType === "video") {
    const video = responseObject(post.video);

    if (
      typeof video.videoId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(video.videoId) ||
      typeof video.durationSeconds !== "number" ||
      !Number.isFinite(video.durationSeconds) ||
      video.durationSeconds <= 0 ||
      video.durationSeconds > 180 ||
      !Number.isSafeInteger(video.width) ||
      video.width <= 0 ||
      !Number.isSafeInteger(video.height) ||
      video.height <= 0
    ) {
      invalidResponse();
    }

    result.video = {
      videoId: video.videoId,
      durationSeconds: video.durationSeconds,
      width: video.width,
      height: video.height
    };
  }

  return result;
}

function mapSavedStatus(result, expectedId, expectedState) {
  responseObject(result);

  const postId = responseId(result.postId);

  if (
    postId !== expectedId ||
    typeof result.saved !== "boolean" ||
    (
      expectedState !== undefined &&
      result.saved !== expectedState
    )
  ) {
    invalidResponse();
  }

  return {
    postId,
    saved: result.saved
  };
}

function mapBatchStatus(result, requestedIds) {
  responseObject(result);

  const statuses = responseObject(result.statuses);
  const allowed = new Set(requestedIds);
  const output = {};

  for (const [id, saved] of Object.entries(statuses)) {
    if (
      responseId(id) !== id ||
      !allowed.has(id) ||
      typeof saved !== "boolean"
    ) {
      invalidResponse();
    }

    output[id] = saved;
  }

  return { statuses: output };
}

function mapSavedCollection(result, actorId, page) {
  responseObject(result);

  if (
    !Array.isArray(result.posts) ||
    result.posts.length > page.limit ||
    typeof result.hasMore !== "boolean"
  ) {
    invalidResponse();
  }

  const posts = result.posts.map(
    post => mapSavedPost(post, actorId)
  );

  if (
    new Set(posts.map(post => post.postId)).size !== posts.length ||
    posts.some(post =>
      page.postType !== null &&
      post.postType !== page.postType
    )
  ) {
    invalidResponse();
  }

  let nextCursor = null;

  if (result.hasMore) {
    const cursor = responseObject(result.nextCursor);
    const last = posts[posts.length - 1];

    nextCursor = {
      savedAt: responseDate(cursor.savedAt),
      postId: responseId(cursor.postId)
    };

    if (
      posts.length !== page.limit ||
      !last ||
      nextCursor.postId !== last.postId ||
      nextCursor.savedAt !== last.savedAt
    ) {
      invalidResponse();
    }
  } else if (result.nextCursor !== null) {
    invalidResponse();
  }

  return {
    posts,
    hasMore: result.hasMore,
    nextCursor
  };
}

function createCommunitySavedPostService({ query }) {
  if (typeof query !== "function") {
    throw new TypeError("Database query function required.");
  }

  async function execute(sql, parameters) {
    requireSavedPostFeatures();
    const response = await query(sql, parameters);
    const result = response?.rows?.[0]?.result;

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid bookmark database response.");
    }

    return result;
  }

  async function list(actorId, input = {}) {
    const actor = validId(actorId);
    const page = validatePagination(input);

    const result = await execute(
      `SELECT public.community_saved_posts_list(
        $1::bigint,
        $2::integer,
        $3::timestamptz,
        $4::bigint,
        $5::text
      ) AS result`,
      [
        actor,
        page.limit,
        page.beforeSavedAt,
        page.beforeId,
        page.postType
      ]
    );

    return mapSavedCollection(result, actor, page);
  }

  async function set(actorId, postId, input) {
    const actor = validId(actorId);
    const id = validId(postId);
    const saved = validateSaveState(input);

    const result = await execute(
      `SELECT public.community_saved_posts_set(
        $1::bigint,
        $2::bigint,
        $3::boolean
      ) AS result`,
      [actor, id, saved]
    );

    return mapSavedStatus(result, id, saved);
  }

  async function status(actorId, postId) {
    const actor = validId(actorId);
    const id = validId(postId);

    const result = await execute(
      `SELECT public.community_saved_posts_status(
        $1::bigint,
        $2::bigint
      ) AS result`,
      [actor, id]
    );

    return mapSavedStatus(result, id);
  }

  async function batchStatus(actorId, input) {
    const actor = validId(actorId);
    const ids = validateBatch(input);

    const result = await execute(
      `SELECT public.community_saved_posts_batch_status(
        $1::bigint,
        $2::bigint[]
      ) AS result`,
      [actor, ids]
    );

    return mapBatchStatus(result, ids);
  }

  return {
    list,
    set,
    status,
    batchStatus
  };
}

module.exports = {
  mapSavedPost,
  mapSavedStatus,
  mapBatchStatus,
  mapSavedCollection,
  requireSavedPostFeatures,
  getSavedPostFeatures,
  createCommunitySavedPostService,
  validatePagination,
  validateTimestamp,
  validateSaveState,
  validateBatch
};

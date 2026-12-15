"use strict";

const {
  validId,
  validatePost,
  validatePagination
} = require("./communityPostService");

const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

function validateVideoId(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new TypeError("Invalid video identifier.");
  }

  return value.toLowerCase();
}

function validateProviderId(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(value)
  ) {
    throw new TypeError("Invalid provider identifier.");
  }

  return value;
}

function validateReservation(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !Object.hasOwn(input, "originalSizeBytes")
  ) {
    throw new TypeError("Invalid video reservation.");
  }

  const size = input.originalSizeBytes;

  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_VIDEO_BYTES
  ) {
    throw new TypeError(
      "Video file must be between 1 byte and 100 MiB."
    );
  }

  return { originalSizeBytes: size };
}

function validateFailureCode(value) {
  if (
    typeof value !== "string" ||
    !/^[a-z0-9_]{1,64}$/.test(value)
  ) {
    throw new TypeError("Invalid failure code.");
  }

  return value;
}

function createCommunityVideoService({ database }) {
  if (!database || typeof database.query !== "function") {
    throw new TypeError("Database is required.");
  }

  async function execute(
    sql,
    parameters,
    { boolean = false, nullable = false } = {}
  ) {
    const response = await database.query(sql, parameters);

    if (response.rows?.length !== 1) {
      throw new Error("Invalid database response.");
    }

    const result = response.rows[0].result;

    if (boolean) {
      if (typeof result !== "boolean") {
        throw new Error("Invalid database response.");
      }

      return result;
    }

    if (nullable && result === null) {
      return null;
    }

    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error("Invalid database response.");
    }

    return result;
  }

  async function reserve(actorId, input) {
    const actor = validId(actorId);
    const data = validateReservation(input);

    return execute(
      `SELECT public.community_videos_reserve(
        $1::bigint,
        $2::bigint
      ) AS result`,
      [actor, data.originalSizeBytes]
    );
  }

  async function attachUpload(actorId, videoId, uploadId) {
    return execute(
      `SELECT public.community_videos_attach_upload(
        $1::bigint,
        $2::uuid,
        $3::text
      ) AS result`,
      [
        validId(actorId),
        validateVideoId(videoId),
        validateProviderId(uploadId)
      ]
    );
  }

  async function getStatus(actorId, videoId) {
    return execute(
      `SELECT public.community_videos_get_status(
        $1::bigint,
        $2::uuid
      ) AS result`,
      [
        validId(actorId),
        validateVideoId(videoId)
      ],
      { nullable: true }
    );
  }

  async function publish(actorId, videoId, input) {
    const post = validatePost(input);

    return execute(
      `SELECT public.community_videos_publish(
        $1::bigint,
        $2::uuid,
        $3::text,
        $4::text
      ) AS result`,
      [
        validId(actorId),
        validateVideoId(videoId),
        post.content,
        post.visibility
      ]
    );
  }

  async function authorizePlayback(actorId, postId) {
    return execute(
      `SELECT public.community_videos_authorize_playback(
        $1::bigint,
        $2::bigint
      ) AS result`,
      [
        validId(actorId),
        validId(postId)
      ],
      { nullable: true }
    );
  }

  async function list(actorId, input = {}) {
    const page = validatePagination(input);

    return execute(
      `SELECT public.community_videos_list(
        $1::bigint,
        $2::integer,
        $3::timestamptz,
        $4::bigint,
        $5::bigint
      ) AS result`,
      [
        validId(actorId),
        page.limit,
        page.beforeCreatedAt,
        page.beforeId,
        page.authorId
      ]
    );
  }

  async function update(actorId, postId, input) {
    const post = validatePost(input);

    return execute(
      `SELECT public.community_videos_update(
        $1::bigint,
        $2::bigint,
        $3::text,
        $4::text
      ) AS result`,
      [
        validId(actorId),
        validId(postId),
        post.content,
        post.visibility
      ]
    );
  }

  // Backend-only failure handling.
  // Never expose this function as an unrestricted API endpoint.

  async function markFailed(videoId, failureCode) {
    return execute(
      `SELECT public.community_videos_mark_failed(
        $1::uuid,
        $2::text
      ) AS result`,
      [
        validateVideoId(videoId),
        validateFailureCode(failureCode)
      ],
      { boolean: true }
    );
  }

  return {
    reserve,
    attachUpload,
    getStatus,
    publish,
    authorizePlayback,
    list,
    update,
    markFailed
  };
}

module.exports = {
  createCommunityVideoService,
  validateVideoId,
  validateReservation,
  MAX_VIDEO_BYTES
};

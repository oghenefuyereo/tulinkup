"use strict";

const {
  validId
} = require("./communityPostService");

const {
  validateVideoId,
  validateReservation
} = require("./communityVideoService");

class VideoUploadError extends Error {
  constructor() {
    super("Unable to initialize video upload.");
    this.name = "VideoUploadError";
  }
}

function createCommunityVideoWorkflow({
  videos,
  provider,
  now = Date.now
}) {
  if (!videos || !provider) {
    throw new TypeError(
      "Video database and provider services are required."
    );
  }

  async function createUpload(actorId, input) {
    const actor = validId(actorId);
    const reservationInput = validateReservation(input);

    // Enforce database permissions and upload quotas
    // before making any provider request.

    const reservation = await videos.reserve(
      actor,
      reservationInput
    );

    if (
      !reservation ||
      reservation.status !== "reserved"
    ) {
      throw new Error("Invalid video reservation response.");
    }

    const videoId = validateVideoId(reservation.videoId);

    const expiresAt = Date.parse(reservation.expiresAt);

    if (
      !Number.isFinite(expiresAt) ||
      expiresAt <= now() ||
      !Number.isInteger(reservation.remainingUploads) ||
      reservation.remainingUploads < 0 ||
      reservation.remainingUploads > 2
    ) {
      throw new Error("Invalid video reservation metadata.");
    }

    let uploadId = null;

    try {
      const upload =
        await provider.createDirectUpload(videoId);

      uploadId = upload.uploadId;

      if (
        typeof uploadId !== "string" ||
        !/^[A-Za-z0-9_-]{1,255}$/.test(uploadId)
      ) {
        uploadId = null;
        throw new VideoUploadError();
      }

      const uploadUrl = new URL(upload.uploadUrl);

      if (
        uploadUrl.protocol !== "https:" ||
        uploadUrl.username ||
        uploadUrl.password
      ) {
        throw new VideoUploadError();
      }

      // Persist the upload before returning its URL.

      const attachment = await videos.attachUpload(
        actor,
        videoId,
        uploadId
      );

      if (
        !attachment ||
        attachment.videoId !== videoId ||
        attachment.status !== "uploading" ||
        expiresAt <= now()
      ) {
        throw new VideoUploadError();
      }

      return {
        videoId,
        status: "uploading",
        uploadUrl: upload.uploadUrl,
        expiresAt: reservation.expiresAt,
        remainingUploads: reservation.remainingUploads
      };

    } catch {
      // Never return an upload URL after initialization fails.

      if (uploadId) {
        try {
          await provider.cancelUpload(uploadId);
        } catch {
          console.warn(
            "Community video upload cancellation pending."
          );
        }
      }

      try {
        await videos.markFailed(
          videoId,
          "provider_error"
        );
      } catch {
        console.warn(
          "Community video failure reconciliation pending."
        );
      }

      throw new VideoUploadError();
    }
  }

  async function createPlayback(actorId, postId) {
    const actor = validId(actorId);
    const id = validId(postId);

    // Database authorization must succeed before signing.

    let authorization;

    try {
      authorization =
        await videos.authorizePlayback(actor, id);
    } catch (error) {
      if (error.code === "P0404") {
        return null;
      }

      throw error;
    }

    if (
      authorization === null ||
      authorization?.available === false
    ) {
      return null;
    }

    if (
      !authorization ||
      validId(authorization.postId) !== id ||
      typeof authorization.playbackId !== "string" ||
      !authorization.playbackId
    ) {
      throw new Error("Invalid playback authorization.");
    }

    const videoId = validateVideoId(
      authorization.videoId
    );

    const access = provider.createPlaybackAccess(
      authorization.playbackId
    );

    return {
      postId: id,
      videoId,
      playbackUrl: access.playbackUrl,
      thumbnailUrl: access.thumbnailUrl,
      expiresAt: access.expiresAt
    };
  }

  return {
    createUpload,
    createPlayback
  };
}

module.exports = {
  createCommunityVideoWorkflow,
  VideoUploadError
};

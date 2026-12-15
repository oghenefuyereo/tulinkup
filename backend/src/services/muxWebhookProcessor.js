"use strict";

const {
  MuxWebhookPayloadError
} = require("./muxWebhookSignature");

const SUPPORTED_EVENTS = new Set([
  "video.upload.asset_created",
  "video.upload.errored",
  "video.upload.cancelled",
  "video.upload.timed_out",
  "video.asset.created",
  "video.asset.ready",
  "video.asset.errored"
]);

class MuxWebhookRetryError extends Error {
  constructor() {
    super("Webhook reconciliation pending.");
    this.name = "MuxWebhookRetryError";
  }
}

function providerId(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(value)
  ) {
    throw new MuxWebhookPayloadError();
  }

  return value;
}

function optionalProviderId(value) {
  return value == null ? null : providerId(value);
}

function hasCommunityReference(event) {
  const reference =
    event.data.passthrough ??
    event.data.new_asset_settings?.passthrough;

  return (
    typeof reference === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(reference)
  );
}

function unmatched(event, known = false) {
  if (known || hasCommunityReference(event)) {
    throw new MuxWebhookRetryError();
  }

  return false;
}

function readyMetadata(asset) {
  // Never approve an asset with public playback access.

  const playbackIds = asset.playback_ids;

  let playbackId = null;

  if (
    Array.isArray(playbackIds) &&
    playbackIds.length > 0 &&
    playbackIds.every(item =>
      item &&
      item.policy === "signed" &&
      typeof item.id === "string" &&
      /^[A-Za-z0-9_-]{1,255}$/.test(item.id)
    )
  ) {
    playbackId = playbackIds[0].id;
  }

  const duration =
    typeof asset.duration === "number" &&
    Number.isFinite(asset.duration) &&
    asset.duration > 0 &&
    asset.duration <= 180
      ? asset.duration
      : null;

  const videoTracks = Array.isArray(asset.tracks)
    ? asset.tracks.filter(
        track => track?.type === "video"
      )
    : [];

  const track =
    videoTracks.length === 1
      ? videoTracks[0]
      : null;

  function dimension(value) {
    return (
      Number.isInteger(value) &&
      value > 0 &&
      value <= 2147483647
    )
      ? value
      : null;
  }

  return {
    playbackId,
    duration,
    width: dimension(track?.max_width),
    height: dimension(track?.max_height)
  };
}

function createMuxWebhookProcessor({ database }) {
  if (!database || typeof database.connect !== "function") {
    throw new TypeError("Database pool is required.");
  }

  async function execute(client, sql, parameters) {
    const response = await client.query(
      sql,
      parameters
    );

    if (response.rows?.length !== 1) {
      throw new Error("Invalid webhook database response.");
    }

    return response.rows[0].result;
  }

  async function executeBoolean(
    client,
    sql,
    parameters
  ) {
    const result = await execute(
      client,
      sql,
      parameters
    );

    if (typeof result !== "boolean") {
      throw new Error("Invalid webhook database response.");
    }

    return result;
  }

  async function markProcessing(
    client,
    uploadId,
    assetId
  ) {
    return executeBoolean(
      client,

      `SELECT public.community_videos_mark_processing(
        $1::text,
        $2::text
      ) AS result`,

      [uploadId, assetId]
    );
  }

  async function markProviderFailed(
    client,
    uploadId,
    assetId,
    failureCode
  ) {
    return executeBoolean(
      client,

      `SELECT public.community_videos_fail_provider(
        $1::text,
        $2::text,
        $3::text
      ) AS result`,

      [uploadId, assetId, failureCode]
    );
  }

  async function dispatch(client, event) {
    const data = event.data;

    if (event.type === "video.upload.asset_created") {
      const uploadId = providerId(data.id);
      const assetId = providerId(data.asset_id);

      const associated = await markProcessing(
        client,
        uploadId,
        assetId
      );

      return associated || unmatched(event);
    }

    if (event.type === "video.asset.created") {
      const assetId = providerId(data.id);

      const uploadId =
        optionalProviderId(data.upload_id);

      if (!uploadId) {
        return false;
      }

      const associated = await markProcessing(
        client,
        uploadId,
        assetId
      );

      return associated || unmatched(event);
    }

    if (event.type === "video.asset.ready") {
      const assetId = providerId(data.id);

      const uploadId =
        optionalProviderId(data.upload_id);

      let associated = false;

      if (uploadId) {
        associated = await markProcessing(
          client,
          uploadId,
          assetId
        );

        if (!associated) {
          return unmatched(event);
        }
      }

      const metadata = readyMetadata(data);

      const result = await execute(
        client,

        `SELECT public.community_videos_mark_ready(
          $1::text,
          $2::text,
          $3::numeric,
          $4::integer,
          $5::integer
        ) AS result`,

        [
          assetId,
          metadata.playbackId,
          metadata.duration,
          metadata.width,
          metadata.height
        ]
      );

      if (!result || typeof result.available !== "boolean") {
        throw new Error("Invalid video readiness response.");
      }

      if (!result.available) {
        return unmatched(event, associated);
      }

      if (
        !["ready", "failed", "expired", "deleted"]
          .includes(result.status)
      ) {
        throw new MuxWebhookRetryError();
      }

      return true;
    }

    if (event.type === "video.asset.errored") {
      const assetId = providerId(data.id);

      const uploadId =
        optionalProviderId(data.upload_id);

      if (uploadId) {
        const associated = await markProcessing(
          client,
          uploadId,
          assetId
        );

        if (!associated) {
          return unmatched(event);
        }
      }

      const matched = await markProviderFailed(
        client,
        uploadId,
        assetId,
        "provider_asset_failed"
      );

      return matched || unmatched(event);
    }

    const failureCodes = {
      "video.upload.errored":
        "provider_upload_failed",

      "video.upload.cancelled":
        "provider_upload_cancelled",

      "video.upload.timed_out":
        "provider_upload_timed_out"
    };

    const failureCode = failureCodes[event.type];

    if (failureCode) {
      const uploadId = providerId(data.id);

      const assetId =
        optionalProviderId(data.asset_id);

      if (assetId) {
        const associated = await markProcessing(
          client,
          uploadId,
          assetId
        );

        if (!associated) {
          return unmatched(event);
        }
      }

      const matched = await markProviderFailed(
        client,
        uploadId,
        assetId,
        failureCode
      );

      return matched || unmatched(event);
    }

    return false;
  }

  async function processEvent(event) {
    // Only call this method after webhook signature
    // verification has succeeded.

    if (
      !event ||
      typeof event.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,255}$/.test(event.id) ||
      typeof event.type !== "string" ||
      !event.data ||
      typeof event.data !== "object" ||
      Array.isArray(event.data)
    ) {
      throw new MuxWebhookPayloadError();
    }

    if (!SUPPORTED_EVENTS.has(event.type)) {
      return {
        duplicate: false,
        ignored: true
      };
    }

    const client = await database.connect();

    let destroyConnection = false;

    try {
      await client.query("BEGIN");

      const registered = await executeBoolean(
        client,

        `SELECT public.community_videos_register_event(
          $1::text,
          $2::text
        ) AS result`,

        [event.id, event.type]
      );

      if (!registered) {
        await client.query("COMMIT");

        return {
          duplicate: true,
          ignored: false
        };
      }

      const handled = await dispatch(
        client,
        event
      );

      const completed = await executeBoolean(
        client,

        `SELECT public.community_videos_complete_event(
          $1::text
        ) AS result`,

        [event.id]
      );

      if (!completed) {
        throw new Error(
          "Webhook completion was not recorded."
        );
      }

      await client.query("COMMIT");

      return {
        duplicate: false,
        ignored: !handled
      };

    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        destroyConnection = true;
      }

      throw error;

    } finally {
      if (destroyConnection) {
        client.release(true);
      } else {
        client.release();
      }
    }
  }

  return { processEvent };
}

module.exports = {
  createMuxWebhookProcessor,
  MuxWebhookRetryError,
  SUPPORTED_EVENTS
};

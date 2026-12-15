"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommunityVideoWorkflow,
  VideoUploadError
} = require("../src/services/communityVideoWorkflow");

const actorId = "15";
const postId = "100";

const videoId =
  "12345678-1234-1234-1234-123456789abc";

const fixedTime = 1800000000000;

const reservation = {
  videoId,
  status: "reserved",
  expiresAt: new Date(
    fixedTime + 3600000
  ).toISOString(),
  remainingUploads: 2
};

const input = {
  originalSizeBytes: 1024
};

function fixture(overrides = {}) {
  const events = [];

  const videos = {
    async reserve(actor, payload) {
      events.push("reserve");

      assert.equal(actor, actorId);
      assert.deepEqual(payload, input);

      return reservation;
    },

    async attachUpload(actor, id, uploadId) {
      events.push("attach");

      assert.equal(actor, actorId);
      assert.equal(id, videoId);
      assert.equal(uploadId, "upload-test");

      return {
        videoId,
        status: "uploading"
      };
    },

    async markFailed(id, code) {
      events.push("failed");

      assert.equal(id, videoId);
      assert.equal(code, "provider_error");

      return true;
    },

    async authorizePlayback(actor, id) {
      events.push("authorize");

      assert.equal(actor, actorId);
      assert.equal(id, postId);

      return {
        postId,
        videoId,
        playbackId: "playback-test"
      };
    },

    ...overrides.videos
  };

  const provider = {
    async createDirectUpload(id) {
      events.push("create");

      assert.equal(id, videoId);

      return {
        uploadId: "upload-test",
        uploadUrl: "https://storage.example.com/upload"
      };
    },

    async cancelUpload(id) {
      events.push("cancel");

      assert.equal(id, "upload-test");

      return { status: "cancelled" };
    },

    createPlaybackAccess(id) {
      events.push("sign");

      assert.equal(id, "playback-test");

      return {
        playbackUrl:
          "https://stream.mux.com/playback-test.m3u8?token=test",

        thumbnailUrl:
          "https://image.mux.com/playback-test/thumbnail.jpg?token=test",

        expiresAt: new Date(
          fixedTime + 300000
        ).toISOString()
      };
    },

    ...overrides.provider
  };

  return {
    events,
    workflow: createCommunityVideoWorkflow({
      videos,
      provider,
      now: overrides.now || (() => fixedTime)
    })
  };
}

test("Upload URL is issued only after database attachment", async () => {
  const { workflow, events } = fixture();

  const result = await workflow.createUpload(
    actorId,
    input
  );

  assert.deepEqual(events, [
    "reserve",
    "create",
    "attach"
  ]);

  assert.equal(result.videoId, videoId);
  assert.equal(result.status, "uploading");
  assert.equal(result.remainingUploads, 2);

  assert.equal(
    result.uploadUrl,
    "https://storage.example.com/upload"
  );

  assert.equal(result.uploadId, undefined);
});

test("Daily quota failure prevents Mux requests", async () => {
  const error = Object.assign(
    new Error("Daily limit exceeded"),
    { code: "P0429" }
  );

  const { workflow, events } = fixture({
    videos: {
      async reserve() {
        throw error;
      }
    }
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    { code: "P0429" }
  );

  assert.deepEqual(events, []);
});

test("Invalid file size prevents downstream requests", async () => {
  const { workflow, events } = fixture();

  await assert.rejects(
    workflow.createUpload(actorId, {
      originalSizeBytes: 104857601
    }),
    TypeError
  );

  assert.deepEqual(events, []);
});

test("Mux creation failure marks reservation failed", async () => {
  const { workflow, events } = fixture({
    provider: {
      async createDirectUpload() {
        throw new Error("Provider unavailable");
      }
    }
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    VideoUploadError
  );

  assert.deepEqual(events, [
    "reserve",
    "failed"
  ]);
});

test("Database attachment failure cancels upload", async () => {
  const { workflow, events } = fixture({
    videos: {
      async attachUpload() {
        throw new Error("Database unavailable");
      }
    }
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    VideoUploadError
  );

  assert.deepEqual(events, [
    "reserve",
    "create",
    "cancel",
    "failed"
  ]);
});

test("Invalid attachment response prevents URL delivery", async () => {
  const { workflow, events } = fixture({
    videos: {
      async attachUpload() {
        return {
          videoId,
          status: "failed"
        };
      }
    }
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    VideoUploadError
  );

  assert.deepEqual(events, [
    "reserve",
    "create",
    "cancel",
    "failed"
  ]);
});

test("Insecure provider URLs are rejected", async () => {
  const { workflow, events } = fixture({
    provider: {
      async createDirectUpload() {
        return {
          uploadId: "upload-test",
          uploadUrl: "http://unsafe.example.com"
        };
      }
    }
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    VideoUploadError
  );

  assert.deepEqual(events, [
    "reserve",
    "cancel",
    "failed"
  ]);
});

test("Expired reservations cannot create Mux uploads", async () => {
  const { workflow, events } = fixture({
    now: () => fixedTime + 7200000
  });

  await assert.rejects(
    workflow.createUpload(actorId, input),
    /Invalid video reservation metadata/
  );

  assert.deepEqual(events, ["reserve"]);
});

test("Playback signing requires database authorization first", async () => {
  const { workflow, events } = fixture();

  const result = await workflow.createPlayback(
    actorId,
    postId
  );

  assert.deepEqual(events, [
    "authorize",
    "sign"
  ]);

  assert.equal(result.postId, postId);
  assert.equal(result.videoId, videoId);
  assert.ok(result.playbackUrl);
  assert.ok(result.thumbnailUrl);
  assert.equal(result.playbackId, undefined);
});

test("Private or unavailable videos cannot be signed", async () => {
  const { workflow, events } = fixture({
    videos: {
      async authorizePlayback() {
        throw Object.assign(
          new Error("Video unavailable"),
          { code: "P0404" }
        );
      }
    }
  });

  assert.equal(
    await workflow.createPlayback(actorId, postId),
    null
  );

  assert.deepEqual(events, []);
});

test("Explicit authorization denial prevents signing", async () => {
  const { workflow, events } = fixture({
    videos: {
      async authorizePlayback() {
        return { available: false };
      }
    }
  });

  assert.equal(
    await workflow.createPlayback(actorId, postId),
    null
  );

  assert.deepEqual(events, []);
});

test("Unexpected authorization errors prevent signing", async () => {
  const { workflow, events } = fixture({
    videos: {
      async authorizePlayback() {
        throw new Error("Database unavailable");
      }
    }
  });

  await assert.rejects(
    workflow.createPlayback(actorId, postId),
    /Database unavailable/
  );

  assert.deepEqual(events, []);
});

test("Mismatched post identifiers prevent signing", async () => {
  const { workflow, events } = fixture({
    videos: {
      async authorizePlayback() {
        return {
          postId: "999",
          videoId,
          playbackId: "playback-test"
        };
      }
    }
  });

  await assert.rejects(
    workflow.createPlayback(actorId, postId),
    /Invalid playback authorization/
  );

  assert.deepEqual(events, []);
});

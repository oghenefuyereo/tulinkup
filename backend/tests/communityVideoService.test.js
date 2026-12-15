"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommunityVideoService,
  validateReservation,
  MAX_VIDEO_BYTES
} = require("../src/services/communityVideoService");

const actorId = "15";
const postId = "100";

const videoId =
  "12345678-1234-1234-1234-123456789abc";

const caption = {
  content: "Learning JavaScript",
  visibility: "followers"
};

const cases = [
  {
    method: "reserve",
    args: [actorId, { originalSizeBytes: 1024 }],
    parameters: [actorId, 1024],
    fn: "community_videos_reserve",
    result: { videoId, status: "reserved" }
  },
  {
    method: "attachUpload",
    args: [actorId, videoId, "upload-test"],
    parameters: [actorId, videoId, "upload-test"],
    fn: "community_videos_attach_upload",
    result: { videoId, status: "uploading" }
  },
  {
    method: "getStatus",
    args: [actorId, videoId],
    parameters: [actorId, videoId],
    fn: "community_videos_get_status",
    result: { videoId, status: "processing" }
  },
  {
    method: "publish",
    args: [actorId, videoId, caption],
    parameters: [
      actorId,
      videoId,
      caption.content,
      caption.visibility
    ],
    fn: "community_videos_publish",
    result: { videoId, postId }
  },
  {
    method: "authorizePlayback",
    args: [actorId, postId],
    parameters: [actorId, postId],
    fn: "community_videos_authorize_playback",
    result: {
      postId,
      playbackId: "playback-test"
    }
  },
  {
    method: "list",
    args: [actorId, { limit: "10" }],
    parameters: [actorId, 10, null, null, null],
    fn: "community_videos_list",
    result: {
      posts: [],
      hasMore: false,
      nextCursor: null
    }
  },
  {
    method: "update",
    args: [actorId, postId, caption],
    parameters: [
      actorId,
      postId,
      caption.content,
      caption.visibility
    ],
    fn: "community_videos_update",
    result: { available: true, postId }
  },
  {
    method: "markFailed",
    args: [videoId, "provider_error"],
    parameters: [videoId, "provider_error"],
    fn: "community_videos_mark_failed",
    result: true
  }
];

for (const item of cases) {
  test(`${item.method} uses parameterized SQL`, async () => {
    let calls = 0;

    const service = createCommunityVideoService({
      database: {
        async query(sql, parameters) {
          calls++;

          assert.ok(sql.includes(`public.${item.fn}(`));

          assert.deepEqual(
            parameters,
            item.parameters
          );

          for (let i = 1; i <= parameters.length; i++) {
            assert.ok(sql.includes(`$${i}`));
          }

          return {
            rows: [{ result: item.result }]
          };
        }
      }
    });

    assert.deepEqual(
      await service[item.method](...item.args),
      item.result
    );

    assert.equal(calls, 1);
  });
}

function noDatabase() {
  return createCommunityVideoService({
    database: {
      async query() {
        assert.fail("Unexpected database call.");
      }
    }
  });
}

test("Valid file size boundaries are accepted", () => {
  assert.equal(MAX_VIDEO_BYTES, 104857600);

  assert.deepEqual(
    validateReservation({ originalSizeBytes: 1 }),
    { originalSizeBytes: 1 }
  );

  assert.deepEqual(
    validateReservation({
      originalSizeBytes: MAX_VIDEO_BYTES
    }),
    { originalSizeBytes: MAX_VIDEO_BYTES }
  );
});

test("Invalid file sizes are rejected", async () => {
  const service = noDatabase();

  for (const size of [
    0,
    -1,
    1.5,
    MAX_VIDEO_BYTES + 1,
    "1024",
    Infinity,
    null
  ]) {
    await assert.rejects(
      service.reserve(actorId, {
        originalSizeBytes: size
      }),
      TypeError
    );
  }
});

test("Client cannot provide an alternative author", async () => {
  await assert.rejects(
    noDatabase().reserve(actorId, {
      originalSizeBytes: 1024,
      authorId: "500"
    }),
    TypeError
  );
});

test("Invalid actor identifiers are rejected", async () => {
  for (const invalid of [
    "0",
    "-1",
    "1 OR 1=1",
    "9223372036854775808"
  ]) {
    await assert.rejects(
      noDatabase().getStatus(invalid, videoId),
      TypeError
    );
  }
});

test("Invalid video identifiers are rejected", async () => {
  await assert.rejects(
    noDatabase().getStatus(actorId, "invalid-video"),
    TypeError
  );
});

test("Invalid provider identifiers are rejected", async () => {
  await assert.rejects(
    noDatabase().attachUpload(
      actorId,
      videoId,
      "../../invalid"
    ),
    TypeError
  );
});

test("Invalid post visibility is rejected", async () => {
  await assert.rejects(
    noDatabase().publish(actorId, videoId, {
      content: "Educational video",
      visibility: "invalid"
    }),
    TypeError
  );
});

test("Oversized captions are rejected", async () => {
  await assert.rejects(
    noDatabase().publish(actorId, videoId, {
      content: "a".repeat(5001),
      visibility: "community"
    }),
    TypeError
  );
});

test("Unrecognized publishing fields are rejected", async () => {
  await assert.rejects(
    noDatabase().publish(actorId, videoId, {
      ...caption,
      playbackId: "untrusted-playback"
    }),
    TypeError
  );
});

test("Invalid feed limits are rejected", async () => {
  await assert.rejects(
    noDatabase().list(actorId, { limit: 100 }),
    TypeError
  );
});

test("Incomplete pagination cursors are rejected", async () => {
  await assert.rejects(
    noDatabase().list(actorId, {
      beforeId: "100"
    }),
    TypeError
  );
});

test("Invalid failure codes are rejected", async () => {
  await assert.rejects(
    noDatabase().markFailed(videoId, "invalid code!"),
    TypeError
  );
});

test("Malformed database responses are rejected", async () => {
  const service = createCommunityVideoService({
    database: {
      async query() {
        return { rows: [] };
      }
    }
  });

  await assert.rejects(
    service.getStatus(actorId, videoId),
    /Invalid database response/
  );
});

test("Unavailable video lookups support null responses", async () => {
  const service = createCommunityVideoService({
    database: {
      async query() {
        return { rows: [{ result: null }] };
      }
    }
  });

  assert.equal(
    await service.getStatus(actorId, videoId),
    null
  );

  assert.equal(
    await service.authorizePlayback(actorId, postId),
    null
  );
});

test("Backend failure operation preserves false results", async () => {
  const service = createCommunityVideoService({
    database: {
      async query() {
        return { rows: [{ result: false }] };
      }
    }
  });

  assert.equal(
    await service.markFailed(videoId, "provider_error"),
    false
  );
});

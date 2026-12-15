"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");

const {
  createCommunityVideoController
} = require("../src/controllers/communityVideoController");

const {
  createCommunityVideoRouter
} = require("../src/routes/communityVideoRoutes");

const videoId =
  "12345678-1234-1234-1234-123456789abc";

const postId = "100";

const timestamp = "2026-12-15T05:00:00.000Z";

const caption = {
  content: "Learning JavaScript",
  visibility: "followers"
};

const uploadInput = {
  originalSizeBytes: 1024
};

const metadata = {
  videoId,
  durationSeconds: 60,
  width: 1280,
  height: 720
};

const videoPost = {
  ...caption,
  postId,
  authorId: "15",
  authorName: "Test Student",
  postType: "video",
  createdAt: timestamp,
  editedAt: null,
  video: metadata
};

const endpoints = [
  ["POST", "/uploads", uploadInput],
  ["GET", `/${videoId}/status`],
  ["POST", `/${videoId}/publish`, caption],
  ["GET", "/posts"],
  ["PATCH", `/posts/${postId}`, caption],
  ["GET", `/posts/${postId}/playback`]
];

async function fixture(t, overrides = {}) {
  const counts = {
    authenticated: 0,
    services: 0
  };

  const videos = {
    async getStatus(actor, id) {
      assert.equal(actor, "15");
      assert.equal(id, videoId);

      return {
        ...metadata,
        status: "ready",
        postId,
        failureCode: null,
        createdAt: timestamp,
        expiresAt: timestamp,
        readyAt: timestamp,
        providerAssetId: "private-asset-id"
      };
    },

    async publish(actor, id) {
      assert.equal(actor, "15");
      assert.equal(id, videoId);

      return {
        postId,
        videoId,
        postType: "video",
        visibility: "followers",
        createdAt: timestamp
      };
    },

    async list() {
      return {
        posts: [{
          ...videoPost,
          providerUploadId: "private-upload-id",
          video: {
            ...metadata,
            providerPlaybackId: "private-playback-id"
          }
        }],
        hasMore: true,
        nextCursor: {
          postId,
          createdAt: timestamp
        }
      };
    },

    async update() {
      return {
        available: true,
        postId,
        editedAt: timestamp,
        visibility: "followers"
      };
    },

    ...overrides.videos
  };

  const workflow = {
    async createUpload(actor, input) {
      assert.equal(actor, "15");
      assert.deepEqual(input, uploadInput);

      return {
        videoId,
        status: "uploading",
        uploadUrl: "https://storage.example.com/upload",
        expiresAt: timestamp,
        remainingUploads: 2
      };
    },

    async createPlayback() {
      return {
        postId,
        videoId,
        playbackUrl:
          "https://stream.mux.com/test.m3u8?token=test",

        thumbnailUrl:
          "https://image.mux.com/test/thumbnail.jpg?token=test",

        expiresAt: timestamp
      };
    },

    ...overrides.workflow
  };

  const controller = createCommunityVideoController({
    enabled: () => overrides.enabled !== false,

    now: () => 1800000000000,

    getServices() {
      counts.services++;
      return { videos, workflow };
    }
  });

  // Test-only authentication. This is never mounted
  // in the production application.

  function authenticate(req, res, next) {
    counts.authenticated++;

    const account = req.get("x-test-account");

    if (account && account !== "anonymous") {
      req.user = {
        userId: "15",
        role: account === "admin"
          ? "admin"
          : ["tutor", "unverified-tutor"].includes(account)
            ? "tutor"
            : "student",
        verificationRequired: [
          "unverified", "unverified-tutor"
        ].includes(account)
      };
    }

    next();
  }

  const app = express();

  app.use(express.json());

  app.use(
    "/api/community/videos",
    createCommunityVideoRouter({
      authenticate,
      controller
    })
  );

  const server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  const baseUrl =
    `http://127.0.0.1:${server.address().port}/api/community/videos`;

  async function request(
    method,
    path,
    {
      account = "student",
      body,
      contentType = "application/json"
    } = {}
  ) {
    const headers = {
      "x-test-account": account
    };

    if (body !== undefined) {
      headers["Content-Type"] = contentType;
    }

    const response = await fetch(
      `${baseUrl}${path}`,
      {
        method,
        headers,
        ...(body !== undefined
          ? {
              body: contentType === "application/json"
                ? JSON.stringify(body)
                : String(body)
            }
          : {})
      }
    );

    return {
      status: response.status,
      data: await response.json(),
      cacheControl:
        response.headers.get("cache-control"),
      retryAfter:
        response.headers.get("retry-after")
    };
  }

  return { request, counts };
}

test("All six endpoints use authentication", async t => {
  const { request, counts } = await fixture(t);

  for (const [method, path, body] of endpoints) {
    const result = await request(method, path, { body });

    const expected = method === "POST" ? 201 : 200;

    assert.equal(result.status, expected);
    assert.equal(result.data.success, true);

    assert.equal(
      result.cacheControl,
      "private, no-store"
    );
  }

  assert.equal(counts.authenticated, 6);
});

test("Disabled feature blocks all video endpoints", async t => {
  const { request, counts } = await fixture(t, {
    enabled: false
  });

  for (const [method, path, body] of endpoints) {
    const result = await request(method, path, { body });

    assert.equal(result.status, 404);
  }

  assert.equal(counts.services, 0);
});

test("Anonymous, administrator and unverified users are blocked", async t => {
  const { request, counts } = await fixture(t);

  for (const [account, status] of [
    ["anonymous", 401],
    ["admin", 403],
    ["unverified-tutor", 403],
    ["unverified", 403]
  ]) {
    const result = await request("GET", "/posts", {
      account
    });

    assert.equal(result.status, status);
  }

  assert.equal(counts.services, 0);
});

test("Private playback returns an indistinguishable 404", async t => {
  const { request } = await fixture(t, {
    workflow: {
      async createPlayback() {
        return null;
      }
    }
  });

  const result = await request(
    "GET",
    `/posts/${postId}/playback`
  );

  assert.equal(result.status, 404);
  assert.equal(result.data.playbackUrl, undefined);
  assert.equal(result.data.thumbnailUrl, undefined);
});

test("Unauthorized video status returns 404", async t => {
  const { request } = await fixture(t, {
    videos: {
      async getStatus() {
        throw Object.assign(
          new Error("Video unavailable"),
          { code: "P0404" }
        );
      }
    }
  });

  const result = await request(
    "GET",
    `/${videoId}/status`
  );

  assert.equal(result.status, 404);
  assert.equal(result.data.videoId, undefined);
});

test("Database quota errors return 429", async t => {
  const { request } = await fixture(t, {
    workflow: {
      async createUpload() {
        throw Object.assign(
          new Error("Daily limit exceeded"),
          { code: "P0429" }
        );
      }
    }
  });

  const result = await request("POST", "/uploads", {
    body: uploadInput
  });

  assert.equal(result.status, 429);
});

test("Database account restrictions return 403", async t => {
  const { request } = await fixture(t, {
    videos: {
      async list() {
        throw Object.assign(
          new Error("Access denied"),
          { code: "42501" }
        );
      }
    }
  });

  const result = await request("GET", "/posts");

  assert.equal(result.status, 403);
});

test("Unexpected query and non-JSON writes are rejected", async t => {
  const { request, counts } = await fixture(t);

  const nonJson = await request("POST", "/uploads", {
    body: "invalid",
    contentType: "text/plain"
  });

  assert.equal(nonJson.status, 400);

  const query = await request(
    "POST",
    "/uploads?authorId=500",
    { body: uploadInput }
  );

  assert.equal(query.status, 400);
  assert.equal(counts.services, 0);
});

test("Feed and status responses remove internal provider IDs", async t => {
  const { request } = await fixture(t);

  const feed = await request("GET", "/posts?limit=1");

  assert.equal(feed.status, 200);

  assert.equal(
    feed.data.posts[0].providerUploadId,
    undefined
  );

  assert.equal(
    feed.data.posts[0].video.providerPlaybackId,
    undefined
  );

  assert.equal(feed.data.posts[0].isOwner, true);

  const status = await request(
    "GET",
    `/${videoId}/status`
  );

  assert.equal(status.status, 200);

  assert.equal(
    status.data.providerAssetId,
    undefined
  );
});

test("Malformed database pagination fails safely", async t => {
  const { request } = await fixture(t, {
    videos: {
      async list() {
        return {
          posts: [videoPost],
          hasMore: true,
          nextCursor: {
            postId: "999",
            createdAt: timestamp
          }
        };
      }
    }
  });

  const result = await request("GET", "/posts");

  assert.equal(result.status, 503);
  assert.equal(result.data.posts, undefined);
});

test("Upload request rate limit is enforced", async t => {
  const { request, counts } = await fixture(t);

  for (let i = 0; i < 5; i++) {
    const result = await request("POST", "/uploads", {
      body: uploadInput
    });

    assert.equal(result.status, 201);
  }

  const denied = await request("POST", "/uploads", {
    body: uploadInput
  });

  assert.equal(denied.status, 429);
  assert.equal(denied.retryAfter, "60");
  assert.equal(counts.services, 5);
});

test("Internal errors do not leak provider details", async t => {
  const { request } = await fixture(t, {
    workflow: {
      async createUpload() {
        throw new Error("Private provider information");
      }
    }
  });

  const result = await request("POST", "/uploads", {
    body: uploadInput
  });

  assert.equal(result.status, 503);

  assert.ok(
    !JSON.stringify(result.data).includes(
      "Private provider information"
    )
  );
});


test("Verified tutor can use all six video endpoints", async t => {
  const { request, counts } = await fixture(t);

  for (const [method, path, body] of endpoints) {
    const result = await request(method, path, {
      account: "tutor",
      body
    });

    assert.equal(
      result.status,
      method === "POST" ? 201 : 200
    );

    assert.equal(result.data.success, true);
    assert.equal(result.cacheControl, "private, no-store");
  }

  assert.equal(counts.authenticated, 6);
});

test("Unauthorized accounts cannot access video services", async t => {
  const { request, counts } = await fixture(t);

  for (const [account, expected] of [
    ["anonymous", 401],
    ["admin", 403],
    ["unverified", 403],
    ["unverified-tutor", 403]
  ]) {
    for (const [method, path, body] of endpoints) {
      const result = await request(method, path, {
        account,
        body
      });

      assert.equal(result.status, expected);
      assert.equal(result.data.uploadUrl, undefined);
      assert.equal(result.data.playbackUrl, undefined);
    }
  }

  assert.equal(counts.services, 0);
});

test("Database tutor upload denial returns 403", async t => {
  const { request } = await fixture(t, {
    workflow: {
      async createUpload() {
        throw Object.assign(
          new Error("Community access denied"),
          { code: "42501" }
        );
      }
    }
  });

  const result = await request("POST", "/uploads", {
    account: "tutor",
    body: uploadInput
  });

  assert.equal(result.status, 403);
  assert.equal(result.data.uploadUrl, undefined);
});

test("Restricted tutor playback returns 404", async t => {
  const { request } = await fixture(t, {
    workflow: {
      async createPlayback() {
        return null;
      }
    }
  });

  const result = await request(
    "GET",
    `/posts/${postId}/playback`,
    { account: "tutor" }
  );

  assert.equal(result.status, 404);
  assert.equal(result.data.playbackUrl, undefined);
  assert.equal(result.data.thumbnailUrl, undefined);
});

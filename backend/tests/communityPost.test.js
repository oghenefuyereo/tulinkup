"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommunityPostService,
  validId,
  validatePost,
  validatePagination
} = require("../src/services/communityPostService");

const {
  createCommunityPostController,
  mapFeed
} = require("../src/controllers/communityPostController");

test("valid bigint identifiers are preserved", () => {
  assert.equal(
    validId("9223372036854775807"),
    "9223372036854775807"
  );
});

test("invalid identifiers are rejected", () => {
  for (const value of [
    "0", "-1", "1 OR 1=1",
    "9223372036854775808", [], null
  ]) {
    assert.throws(() => validId(value));
  }
});

test("valid educational post is accepted", () => {
  assert.deepEqual(
    validatePost({
      content: " Learning JavaScript ",
      visibility: "followers"
    }),
    {
      content: "Learning JavaScript",
      visibility: "followers"
    }
  );
});

test("blank posts are rejected", () => {
  assert.throws(() => validatePost({
    content: "   ",
    visibility: "community"
  }));
});

test("oversized posts are rejected", () => {
  assert.throws(() => validatePost({
    content: "a".repeat(5001),
    visibility: "community"
  }));
});

test("invalid visibility is rejected", () => {
  assert.throws(() => validatePost({
    content: "Hello",
    visibility: "invalid"
  }));
});

test("client-supplied author identity is rejected", () => {
  assert.throws(() => validatePost({
    content: "Hello",
    visibility: "community",
    authorId: "99"
  }));
});

test("invalid pagination is rejected", () => {
  assert.throws(() => validatePagination({
    limit: "21"
  }));

  assert.throws(() => validatePagination({
    beforeId: "10"
  }));
});

test("cursor preserves microsecond precision", () => {
  const date = "2026-12-14T12:00:00.123456Z";

  const result = validatePagination({
    beforeCreatedAt: date,
    beforeId: "10"
  });

  assert.equal(result.beforeCreatedAt, date);
});

test("create uses parameterized SQL", async () => {
  const service = createCommunityPostService({
    database: {
      async query(sql, values) {
        assert.match(sql, /\$1::bigint/);
        assert.deepEqual(values, [
          "1", "Learning SQL", "followers"
        ]);

        return {
          rows: [{ result: { postId: "10" } }]
        };
      }
    }
  });

  const result = await service.create("1", {
    content: "Learning SQL",
    visibility: "followers"
  });

  assert.equal(result.postId, "10");
});

test("feed filters unexpected private fields", () => {
  const result = mapFeed({
    posts: [{
      postId: "10",
      authorId: "1",
      authorName: "Test Student",
      postType: "text",
      content: "Learning SQL",
      visibility: "followers",
      createdAt: "2026-12-14T12:00:00Z",
      editedAt: null,
      email: "private@example.com",
      isOwner: false
    }],
    hasMore: false,
    nextCursor: null
  }, "1");

  assert.equal(result.posts[0].email, undefined);
  assert.equal(result.posts[0].isOwner, true);
});

function response() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

function request(overrides = {}) {
  return {
    user: { userId: "1", role: "student" },
    query: {},
    params: {},
    is: () => true,
    ...overrides
  };
}

test("disabled feature rejects requests", async () => {
  const controller = createCommunityPostController({
    service: {},
    enabled: () => false
  });

  const res = response();

  await controller.list(request(), res);

  assert.equal(res.statusCode, 404);
});

test("unauthenticated requests are rejected", async () => {
  const controller = createCommunityPostController({
    service: {},
    enabled: () => true
  });

  const res = response();

  await controller.list(
    request({ user: null }), res
  );

  assert.equal(res.statusCode, 401);
});

test("administrator access is rejected", async () => {
  const controller = createCommunityPostController({
    service: {},
    enabled: () => true
  });

  const res = response();

  await controller.list(request({
    user: { userId: "2", role: "admin" }
  }), res);

  assert.equal(res.statusCode, 403);
});

test("database rate limits return HTTP 429", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async list() {
        throw Object.assign(new Error(), {
          code: "P0429"
        });
      }
    }
  });

  const res = response();

  await controller.list(request(), res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["Retry-After"], "60");
});

test("unavailable post returns HTTP 404", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async remove() {
        return { available: false };
      }
    }
  });

  const res = response();

  await controller.remove(request({
    params: { postId: "10" }
  }), res);

  assert.equal(res.statusCode, 404);
});

test("API write rate limit rejects excess attempts", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async create() {
        throw new TypeError("Invalid content");
      }
    }
  });

  for (let i = 0; i < 10; i++) {
    const res = response();
    await controller.create(request(), res);
    assert.equal(res.statusCode, 400);
  }

  const res = response();
  await controller.create(request(), res);

  assert.equal(res.statusCode, 429);
});


test("verified tutor can retrieve community posts", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async list(actor) {
        assert.equal(actor, "2");
        return {
          posts: [],
          hasMore: false,
          nextCursor: null
        };
      }
    }
  });

  const res = response();

  await controller.list(request({
    user: {
      userId: "2",
      role: "tutor",
      verificationRequired: false
    }
  }), res);

  assert.equal(res.statusCode, 200);
});

test("unverified tutor cannot retrieve posts", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async list() {
        assert.fail("Unauthorized service access");
      }
    }
  });

  const res = response();

  await controller.list(request({
    user: {
      userId: "2",
      role: "tutor",
      verificationRequired: true
    }
  }), res);

  assert.equal(res.statusCode, 403);
});

test("database tutor eligibility denial returns 403", async () => {
  const controller = createCommunityPostController({
    enabled: () => true,
    service: {
      async list() {
        throw Object.assign(
          new Error("Community access denied"),
          { code: "42501" }
        );
      }
    }
  });

  const res = response();

  await controller.list(request({
    user: {
      userId: "2",
      role: "tutor",
      verificationRequired: false
    }
  }), res);

  assert.equal(res.statusCode, 403);
});

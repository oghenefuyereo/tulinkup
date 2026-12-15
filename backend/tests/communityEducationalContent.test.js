"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommunityPostService,
  validateEducationalPost,
  validateEducationalPagination,
  validateResourceUrl,
  validateResolution
} = require("../src/services/communityPostService");

const {
  createCommunityPostController,
  mapEducationalFeed
} = require("../src/controllers/communityPostController");

const now = "2026-12-14T20:00:00.123456Z";

const question = {
  postType: "question",
  title: "How does recursion work?",
  subject: "Computer Science",
  content: "Can someone explain recursion?",
  visibility: "community"
};

const resource = {
  ...question,
  postType: "resource",
  title: "JavaScript documentation",
  resourceUrl: "https://developer.mozilla.org/en-US/docs/Web/JavaScript"
};

function databasePost(overrides = {}) {
  return {
    ...question,
    postId: "20",
    authorId: "10",
    authorName: "Test Student",
    resourceUrl: null,
    questionStatus: "open",
    acceptedAnswerId: null,
    resolvedAt: null,
    createdAt: now,
    editedAt: null,
    isOwner: false,
    ...overrides
  };
}

function feed(posts) {
  return {
    posts,
    hasMore: false,
    nextCursor: null
  };
}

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
    user: {
      userId: "10",
      role: "student",
      verificationRequired: false
    },
    query: {},
    params: { postId: "20" },
    body: question,
    is: type => type === "application/json",
    ...overrides
  };
}

function controller(service = {}, options = {}) {
  return createCommunityPostController({
    service,
    enabled: () => true,
    educationalEnabled: () => true,
    ...options
  });
}

test("valid academic question accepted", () => {
  const result = validateEducationalPost(question);
  assert.equal(result.postType, "question");
  assert.equal(result.resourceUrl, null);
});

test("valid educational resource accepted", () => {
  const result = validateEducationalPost(resource);
  assert.equal(result.resourceUrl, resource.resourceUrl);
});

test("legacy text post accepted by versioned validator", () => {
  const result = validateEducationalPost({
    content: "Hello students",
    visibility: "followers"
  });

  assert.equal(result.postType, "text");
  assert.equal(result.title, null);
});

const invalidPosts = [
  ["unknown post type", { postType: "video" }],
  ["missing title", { title: undefined }],
  ["blank title", { title: "   " }],
  ["oversized title", { title: "a".repeat(201) }],
  ["missing subject", { subject: undefined }],
  ["oversized subject", { subject: "a".repeat(101) }],
  ["question with resource URL", {
    resourceUrl: "https://example.com"
  }],
  ["resource without URL", { postType: "resource" }],
  ["author impersonation", { authorId: "99" }],
  ["client-supplied question status", {
    questionStatus: "resolved"
  }],
  ["client-supplied accepted answer", {
    acceptedAnswerId: "99"
  }]
];

for (const [name, changes] of invalidPosts) {
  test(`rejects ${name}`, () => {
    assert.throws(() =>
      validateEducationalPost({
        ...question,
        ...changes
      })
    );
  });
}

const unsafeUrls = [
  "http://example.com",
  "javascript:alert(1)",
  "data:text/html,hello",
  "https://localhost",
  "https://127.0.0.1",
  "https://192.168.1.1",
  "https://[::1]",
  "https://example.com:8080",
  "https://user@example.com",
  "https://example.com\\evil.com",
  "https://example.com/a b",
  "https://server.internal",
  "https://example..com",
  "https://-example.com"
];

for (const url of unsafeUrls) {
  test(`rejects unsafe URL: ${url}`, () => {
    assert.throws(() => validateResourceUrl(url));
  });
}

test("valid HTTPS URL preserved", () => {
  assert.equal(
    validateResourceUrl(resource.resourceUrl),
    resource.resourceUrl
  );
});

test("question feed filter accepted", () => {
  assert.equal(
    validateEducationalPagination({
      postType: "question",
      limit: "10"
    }).postType,
    "question"
  );
});

test("unknown feed filter rejected", () => {
  assert.throws(() =>
    validateEducationalPagination({
      postType: "video"
    })
  );
});

test("duplicate filter rejected", () => {
  assert.throws(() =>
    validateEducationalPagination({
      postType: ["question", "resource"]
    })
  );
});

test("resolution without accepted answer supported", () => {
  assert.equal(
    validateResolution({
      questionStatus: "resolved"
    }).acceptedAnswerId,
    null
  );
});

test("accepted answer preserves bigint precision", () => {
  assert.equal(
    validateResolution({
      questionStatus: "resolved",
      acceptedAnswerId: "9223372036854775807"
    }).acceptedAnswerId,
    "9223372036854775807"
  );
});

test("open question cannot retain accepted answer", () => {
  assert.throws(() =>
    validateResolution({
      questionStatus: "open",
      acceptedAnswerId: "30"
    })
  );
});

test("invalid resolution state rejected", () => {
  assert.throws(() =>
    validateResolution({
      questionStatus: "pending"
    })
  );
});

test("resolution actor override rejected", () => {
  assert.throws(() =>
    validateResolution({
      questionStatus: "resolved",
      actorId: "99"
    })
  );
});

test("all four service operations use parameterized SQL", async () => {
  const calls = [];

  const service = createCommunityPostService({
    database: {
      async query(sql, params) {
        calls.push({ sql, params });
        return { rows: [{ result: {} }] };
      }
    }
  });

  await service.createEducational("10", question);

  await service.listEducational("10", {
    postType: "question",
    limit: "10"
  });

  await service.updateEducational(
    "10", "20", resource
  );

  await service.setResolution("10", "20", {
    questionStatus: "resolved",
    acceptedAnswerId: "30"
  });

  assert.equal(calls.length, 4);

  assert.match(
    calls[0].sql,
    /community_posts_create_v2/
  );

  assert.deepEqual(calls[0].params, [
    "10",
    question.content,
    question.visibility,
    "question",
    question.title,
    question.subject,
    null
  ]);

  assert.match(
    calls[1].sql,
    /community_posts_list_v2/
  );

  assert.equal(calls[1].params[5], "question");

  assert.match(
    calls[2].sql,
    /community_posts_update_v2/
  );

  assert.equal(calls[2].params[1], "20");
  assert.equal(calls[2].params[7], resource.resourceUrl);

  assert.match(
    calls[3].sql,
    /community_questions_set_resolution/
  );

  assert.deepEqual(calls[3].params, [
    "10", "20", "resolved", "30"
  ]);
});

const page = {
  limit: 20,
  postType: null,
  authorId: null
};

test("educational feed strips private fields", () => {
  const result = mapEducationalFeed(
    feed([
      databasePost({
        email: "private@example.com",
        passwordHash: "private"
      })
    ]),
    "10",
    page
  );

  assert.equal(result.posts[0].email, undefined);
  assert.equal(result.posts[0].passwordHash, undefined);
  assert.equal(result.posts[0].isOwner, true);
});

test("ownership derived from authenticated actor", () => {
  const result = mapEducationalFeed(
    feed([databasePost({ isOwner: true })]),
    "99",
    page
  );

  assert.equal(result.posts[0].isOwner, false);
});

test("duplicate posts rejected", () => {
  assert.throws(() =>
    mapEducationalFeed(
      feed([databasePost(), databasePost()]),
      "10",
      page
    )
  );
});

test("incorrect content type filter rejected", () => {
  assert.throws(() =>
    mapEducationalFeed(
      feed([databasePost()]),
      "10",
      { ...page, postType: "resource" }
    )
  );
});

test("incorrect author filter rejected", () => {
  assert.throws(() =>
    mapEducationalFeed(
      feed([databasePost()]),
      "10",
      { ...page, authorId: "99" }
    )
  );
});

test("invalid open question state rejected", () => {
  assert.throws(() =>
    mapEducationalFeed(
      feed([
        databasePost({ acceptedAnswerId: "30" })
      ]),
      "10",
      page
    )
  );
});

test("resolved question can hide unavailable answer", () => {
  const result = mapEducationalFeed(
    feed([
      databasePost({
        questionStatus: "resolved",
        resolvedAt: now,
        acceptedAnswerId: null
      })
    ]),
    "10",
    page
  );

  assert.equal(
    result.posts[0].acceptedAnswerId,
    null
  );

  assert.equal(
    result.posts[0].questionStatus,
    "resolved"
  );
});

test("educational feature flag enforced", async () => {
  const api = controller({}, {
    educationalEnabled: () => false
  });

  const res = response();

  await api.listEducational(request(), res);

  assert.equal(res.statusCode, 404);
});

test("unauthenticated educational request rejected", async () => {
  const res = response();

  await controller().listEducational(
    request({ user: null }),
    res
  );

  assert.equal(res.statusCode, 401);
});

test("administrator educational request rejected", async () => {
  const res = response();

  await controller().createEducational(
    request({
      user: { userId: "10", role: "admin" }
    }),
    res
  );

  assert.equal(res.statusCode, 403);
});

test("unverified student rejected", async () => {
  const res = response();

  await controller().listEducational(
    request({
      user: {
        userId: "10",
        role: "student",
        verificationRequired: true
      }
    }),
    res
  );

  assert.equal(res.statusCode, 403);
});

test("educational question creation returns 201", async () => {
  const api = controller({
    async createEducational(actor, input) {
      assert.equal(actor, "10");
      assert.equal(input.postType, "question");

      return {
        postId: "20",
        createdAt: now,
        visibility: input.visibility,
        privateField: "hidden"
      };
    }
  });

  const res = response();

  await api.createEducational(request(), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.postId, "20");
  assert.equal(res.body.privateField, undefined);
});

test("educational feed returns 200", async () => {
  const api = controller({
    async listEducational(actor) {
      assert.equal(actor, "10");
      return feed([databasePost()]);
    }
  });

  const res = response();

  await api.listEducational(request(), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.posts[0].postType, "question");
});

test("educational update returns 200", async () => {
  const api = controller({
    async updateEducational(actor, id, input) {
      assert.equal(actor, "10");
      assert.equal(id, "20");

      return {
        available: true,
        postId: id,
        editedAt: now,
        visibility: input.visibility
      };
    }
  });

  const res = response();

  await api.updateEducational(request(), res);

  assert.equal(res.statusCode, 200);
});

test("unavailable educational update returns 404", async () => {
  const api = controller({
    async updateEducational() {
      return { available: false };
    }
  });

  const res = response();

  await api.updateEducational(request(), res);

  assert.equal(res.statusCode, 404);
});

test("question resolution returns accepted answer", async () => {
  const api = controller({
    async setResolution(actor, id, input) {
      assert.equal(actor, "10");

      return {
        postId: id,
        questionStatus: input.questionStatus,
        acceptedAnswerId: input.acceptedAnswerId,
        resolvedAt: now
      };
    }
  });

  const res = response();

  await api.setResolution(
    request({
      body: {
        questionStatus: "resolved",
        acceptedAnswerId: "30"
      }
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.acceptedAnswerId, "30");
});

test("reopening question clears accepted answer", async () => {
  const api = controller({
    async setResolution(actor, id) {
      return {
        postId: id,
        questionStatus: "open",
        acceptedAnswerId: null,
        resolvedAt: null
      };
    }
  });

  const res = response();

  await api.setResolution(
    request({
      body: { questionStatus: "open" }
    }),
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.acceptedAnswerId, null);
});

test("unexpected accepted answer rejected", async () => {
  const api = controller({
    async setResolution() {
      return {
        postId: "20",
        questionStatus: "resolved",
        acceptedAnswerId: "99",
        resolvedAt: now
      };
    }
  });

  const res = response();

  await api.setResolution(
    request({
      body: {
        questionStatus: "resolved",
        acceptedAnswerId: "30"
      }
    }),
    res
  );

  assert.equal(res.statusCode, 503);
});

for (const [code, expected] of [
  ["P0404", 404],
  ["P0429", 429],
  ["42501", 403],
  ["22023", 400],
  ["XX000", 503]
]) {
  test(`educational database error ${code} returns ${expected}`, async () => {
    const api = controller({
      async setResolution() {
        throw Object.assign(
          new Error("Private database information"),
          { code }
        );
      }
    });

    const res = response();

    await api.setResolution(
      request({
        body: { questionStatus: "resolved" }
      }),
      res
    );

    assert.equal(res.statusCode, expected);

    assert.equal(
      JSON.stringify(res.body).includes(
        "Private database information"
      ),
      false
    );
  });
}

test("educational mutations require JSON", async () => {
  const res = response();

  await controller().createEducational(
    request({ is: () => false }),
    res
  );

  assert.equal(res.statusCode, 400);
});

test("educational mutations reject query parameters", async () => {
  const res = response();

  await controller().createEducational(
    request({ query: { actorId: "99" } }),
    res
  );

  assert.equal(res.statusCode, 400);
});

test("legacy and educational writes share rate limits", async () => {
  const api = controller({
    async create() {
      return {
        postId: "20",
        createdAt: now,
        visibility: "community"
      };
    },
    async createEducational() {
      return {
        postId: "21",
        createdAt: now,
        visibility: "community"
      };
    }
  });

  for (let i = 0; i < 10; i++) {
    const res = response();

    await api.create(
      request({
        body: {
          content: "Test post",
          visibility: "community"
        }
      }),
      res
    );

    assert.equal(res.statusCode, 201);
  }

  const res = response();

  await api.createEducational(request(), res);

  assert.equal(res.statusCode, 429);
});


for (const input of [question, resource]) {
  test(`verified tutor can publish ${input.postType}`, async () => {
    const api = controller({
      async createEducational(actor, body) {
        assert.equal(actor, "10");
        assert.equal(body.postType, input.postType);

        return {
          postId: "20",
          createdAt: now,
          visibility: body.visibility
        };
      }
    });

    const res = response();

    await api.createEducational(request({
      user: {
        userId: "10",
        role: "tutor",
        verificationRequired: false
      },
      body: input
    }), res);

    assert.equal(res.statusCode, 201);
  });
}

test("verified tutor can retrieve educational feed", async () => {
  const api = controller({
    async listEducational(actor) {
      assert.equal(actor, "10");
      return feed([databasePost()]);
    }
  });

  const res = response();

  await api.listEducational(request({
    user: {
      userId: "10",
      role: "tutor",
      verificationRequired: false
    }
  }), res);

  assert.equal(res.statusCode, 200);
});

test("unverified tutor cannot publish educational content", async () => {
  const api = controller({
    async createEducational() {
      assert.fail("Unauthorized service access");
    }
  });

  const res = response();

  await api.createEducational(request({
    user: {
      userId: "10",
      role: "tutor",
      verificationRequired: true
    }
  }), res);

  assert.equal(res.statusCode, 403);
});

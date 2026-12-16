"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "../src/lib/communitySavedPostProxy.js"
  ),
  "utf8"
);

const FLAGS = [
  "NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED",
  "NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED",
  "NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED",
  "NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED",
  "NEXT_PUBLIC_COMMUNITY_SAVED_POSTS_ENABLED"
];

const ORIGIN = "https://example.test";
const BASE = "/api/community/saved-posts";

function setup(options = {}) {
  const calls = [];

  const env = {
    API_URL: "https://backend.example.test",
    ...Object.fromEntries(
      FLAGS.map(flag => [flag, "true"])
    ),
    ...options.env
  };

  const token = Object.hasOwn(options, "token")
    ? options.token
    : "synthetic-test-token";

  const mockFetch = async (url, config) => {
    calls.push({ url, config });

    if (options.networkError) {
      throw new Error("Private upstream details");
    }

    return new Response(
      JSON.stringify(
        options.response ?? {
          success: true,
          enabled: true,
          posts: [],
          hasMore: false,
          nextCursor: null
        }
      ),
      {
        status: options.status ?? 200,
        headers: {
          "Content-Type":
            options.contentType ?? "application/json"
        }
      }
    );
  };

  const cleaned = source
    .replace(/^import .*;$/gm, "")
    .replace(/^export /gm, "");

  const load = new Function(
    "NextResponse",
    "cookies",
    "fetch",
    "process",
    cleaned + `
      return {
        proxyCommunitySavedPosts,
        validateSavedQuery,
        validateSavedBody,
        mapSavedResponse
      };
    `
  );

  const api = load(
    {
      json: (body, init) =>
        Response.json(body, init)
    },
    async () => ({
      get: name =>
        name === "tulinkup_token" && token
          ? { value: token }
          : undefined
    }),
    mockFetch,
    { env }
  );

  async function request(
    operation = "list",
    config = {}
  ) {
    const method = config.method ?? {
      list: "GET",
      status: "GET",
      set: "PUT",
      batch: "POST"
    }[operation];

    const headers = {
      Origin: ORIGIN,
      ...(config.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
      ...config.headers
    };

    const req = new Request(
      ORIGIN + BASE + (config.query ?? ""),
      {
        method,
        headers,
        ...(config.body !== undefined
          ? { body: JSON.stringify(config.body) }
          : {})
      }
    );

    const result =
      await api.proxyCommunitySavedPosts(
        req,
        operation,
        config.postId ?? null
      );

    return {
      status: result.status,
      headers: result.headers,
      body: await result.json()
    };
  }

  return { ...api, calls, request };
}

const success = {
  success: true,
  enabled: true
};

const timestamp =
  "2026-12-15T20:00:00.123456+00:00";

function post(extra = {}) {
  return {
    postId: "10",
    authorId: "20",
    authorName: "Test learner",
    postType: "text",
    content: "Educational content",
    visibility: "community",
    createdAt: timestamp,
    editedAt: null,
    savedAt: timestamp,
    saved: true,
    isOwner: false,
    ...extra
  };
}

function collection(posts, extra = {}) {
  return {
    ...success,
    posts,
    hasMore: false,
    nextCursor: null,
    ...extra
  };
}

test("Authenticated collection request", async () => {
  const api = setup();
  const result = await api.request();

  assert.equal(result.status, 200);
  assert.equal(api.calls.length, 1);

  const call = api.calls[0];

  assert.equal(
    call.url,
    "https://backend.example.test" + BASE
  );

  assert.equal(
    call.config.headers.Authorization,
    "Bearer synthetic-test-token"
  );

  assert.equal(call.config.cache, "no-store");
  assert.equal(call.config.redirect, "error");

  assert.equal(
    result.headers.get("cache-control"),
    "private, no-store"
  );

  assert.equal(
    result.headers.get("x-content-type-options"),
    "nosniff"
  );
});

for (const flag of FLAGS) {
  test(`Disabled dependency: ${flag}`, async () => {
    const api = setup({
      env: { [flag]: "false" }
    });

    assert.equal((await api.request()).status, 404);
    assert.equal(api.calls.length, 0);
  });
}

test("Missing session denied", async () => {
  const api = setup({ token: null });

  assert.equal((await api.request()).status, 401);
  assert.equal(api.calls.length, 0);
});

for (const saved of [true, false]) {
  test(`Bookmark mutation: ${saved}`, async () => {
    const api = setup({
      response: {
        ...success,
        postId: "10",
        saved
      }
    });

    const result = await api.request("set", {
      postId: "10",
      body: { saved }
    });

    assert.equal(result.status, 200);
    assert.equal(result.body.saved, saved);
    assert.equal(api.calls[0].config.method, "PUT");

    assert.equal(
      api.calls[0].url,
      "https://backend.example.test" + BASE + "/10"
    );

    assert.deepEqual(
      JSON.parse(api.calls[0].config.body),
      { saved }
    );
  });
}

test("Individual bookmark status", async () => {
  const api = setup({
    response: {
      ...success,
      postId: "10",
      saved: true
    }
  });

  const result = await api.request("status", {
    postId: "10"
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.saved, true);

  assert.ok(
    api.calls[0].url.endsWith("/10/status")
  );
});

test("Batch deduplication and private omissions", async () => {
  const api = setup({
    response: {
      ...success,
      statuses: { "10": true }
    }
  });

  const result = await api.request("batch", {
    body: {
      postIds: ["10", "10", "20"]
    }
  });

  assert.equal(result.status, 200);

  assert.deepEqual(
    JSON.parse(api.calls[0].config.body),
    { postIds: ["10", "20"] }
  );

  assert.deepEqual(
    result.body.statuses,
    { "10": true }
  );

  assert.ok(
    api.calls[0].url.endsWith("/batch-status")
  );
});

const invalid = [
  ["Invalid limit", "list", {
    query: "?limit=21"
  }],
  ["Duplicate query", "list", {
    query: "?limit=1&limit=2"
  }],
  ["Unknown filter", "list", {
    query: "?postType=unknown"
  }],
  ["Incomplete cursor", "list", {
    query: "?beforeId=10"
  }],
  ["Injected actor query", "list", {
    query: "?actorId=99"
  }],
  ["Invalid identifier", "status", {
    postId: "0"
  }],
  ["Overflow identifier", "status", {
    postId: "9223372036854775808"
  }],
  ["Wrong method", "list", {
    method: "POST"
  }],
  ["Invalid save state", "set", {
    postId: "10",
    body: { saved: "true" }
  }],
  ["Injected actor body", "set", {
    postId: "10",
    body: { saved: true, actorId: "99" }
  }],
  ["Cross-origin write", "set", {
    postId: "10",
    body: { saved: true },
    headers: {
      Origin: "https://other.example.test"
    }
  }],
  ["Invalid content type", "set", {
    postId: "10",
    body: { saved: true },
    headers: {
      "Content-Type": "text/plain"
    }
  }],
  ["Empty batch", "batch", {
    body: { postIds: [] }
  }],
  ["Oversized batch", "batch", {
    body: {
      postIds: Array.from(
        { length: 51 },
        (_, i) => String(i + 1)
      )
    }
  }],
  ["Oversized body", "set", {
    postId: "10",
    body: { saved: "x".repeat(17000) }
  }]
];

for (const [name, operation, config] of invalid) {
  test(name, async () => {
    const api = setup();
    const result = await api.request(
      operation,
      config
    );

    assert.equal(result.status, 400);
    assert.equal(api.calls.length, 0);
  });
}

test("Text post private fields excluded", async () => {
  const api = setup({
    response: collection([
      post({
        email: "private@example.test",
        passwordHash: "private"
      })
    ])
  });

  const result = await api.request();

  assert.equal(result.status, 200);
  assert.equal(result.body.posts[0].savedAt, timestamp);

  assert.ok(
    !Object.hasOwn(result.body.posts[0], "email")
  );

  assert.ok(
    !Object.hasOwn(
      result.body.posts[0],
      "passwordHash"
    )
  );
});

test("Question metadata preserved", async () => {
  const api = setup({
    response: collection([
      post({
        postType: "question",
        title: "Programming question",
        subject: "JavaScript",
        questionStatus: "open",
        resolvedAt: null,
        acceptedAnswerId: null
      })
    ])
  });

  const result = await api.request();

  assert.equal(result.status, 200);
  assert.equal(
    result.body.posts[0].questionStatus,
    "open"
  );
});

test("Resource metadata preserved", async () => {
  const api = setup({
    response: collection([
      post({
        postType: "resource",
        title: "Learning resource",
        subject: "Programming",
        resourceUrl: "https://example.test/resource"
      })
    ])
  });

  assert.equal((await api.request()).status, 200);
});

test("Unsafe resource URL rejected", async () => {
  const api = setup({
    response: collection([
      post({
        postType: "resource",
        title: "Resource",
        subject: null,
        resourceUrl: "javascript:alert(1)"
      })
    ])
  });

  assert.equal((await api.request()).status, 503);
});

test("Video provider identifiers excluded", async () => {
  const api = setup({
    response: collection([
      post({
        postType: "video",
        video: {
          videoId:
            "12345678-1234-1234-1234-123456789abc",
          durationSeconds: 60,
          width: 1280,
          height: 720,
          providerAssetId: "private",
          providerPlaybackId: "private"
        }
      })
    ])
  });

  const result = await api.request();

  assert.equal(result.status, 200);

  assert.deepEqual(
    Object.keys(result.body.posts[0].video).sort(),
    [
      "videoId",
      "durationSeconds",
      "width",
      "height"
    ].sort()
  );
});

test("Duplicate posts rejected", async () => {
  const api = setup({
    response: collection([post(), post()])
  });

  assert.equal((await api.request()).status, 503);
});

test("Mismatched content filter rejected", async () => {
  const api = setup({
    response: collection([post()])
  });

  const result = await api.request("list", {
    query: "?postType=video"
  });

  assert.equal(result.status, 503);
});

test("Valid pagination cursor preserved", async () => {
  const api = setup({
    response: collection([post()], {
      hasMore: true,
      nextCursor: {
        postId: "10",
        savedAt: timestamp
      }
    })
  });

  const result = await api.request("list", {
    query: "?limit=1"
  });

  assert.equal(result.status, 200);
  assert.equal(
    result.body.nextCursor.savedAt,
    timestamp
  );
});

test("Invalid pagination cursor rejected", async () => {
  const api = setup({
    response: collection([post()], {
      hasMore: true,
      nextCursor: {
        postId: "99",
        savedAt: timestamp
      }
    })
  });

  const result = await api.request("list", {
    query: "?limit=1"
  });

  assert.equal(result.status, 503);
});

test("Unexpected batch identifier rejected", async () => {
  const api = setup({
    response: {
      ...success,
      statuses: { "99": true }
    }
  });

  const result = await api.request("batch", {
    body: { postIds: ["10"] }
  });

  assert.equal(result.status, 503);
});

test("Mismatched mutation response rejected", async () => {
  const api = setup({
    response: {
      ...success,
      postId: "10",
      saved: false
    }
  });

  const result = await api.request("set", {
    postId: "10",
    body: { saved: true }
  });

  assert.equal(result.status, 503);
});

for (const status of [
  400, 401, 403, 404, 415, 429, 503, 500
]) {
  test(`Safe upstream error ${status}`, async () => {
    const api = setup({
      status,
      response: {
        message: "Private database details"
      }
    });

    const result = await api.request();

    assert.equal(
      result.status,
      status === 500 ? 503 : status
    );

    assert.ok(
      !JSON.stringify(result.body).includes(
        "Private database details"
      )
    );

    if (status === 429) {
      assert.equal(
        result.headers.get("retry-after"),
        "60"
      );
    }
  });
}

test("Network failure handled safely", async () => {
  const api = setup({ networkError: true });
  const result = await api.request();

  assert.equal(result.status, 503);

  assert.ok(
    !JSON.stringify(result.body).includes(
      "Private upstream details"
    )
  );
});

test("Non-JSON upstream response rejected", async () => {
  const api = setup({
    contentType: "text/html"
  });

  assert.equal((await api.request()).status, 503);
});

test("Unexpected success status rejected", async () => {
  const api = setup({ status: 201 });

  assert.equal((await api.request()).status, 503);
});

test("Oversized upstream response rejected", async () => {
  const api = setup({
    response: collection([], {
      unexpected: "x".repeat(1048577)
    })
  });

  assert.equal((await api.request()).status, 503);
});

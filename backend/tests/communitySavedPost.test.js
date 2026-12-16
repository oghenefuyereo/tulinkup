"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
  createCommunitySavedPostRoutes
} = require("../src/routes/communitySavedPostRoutes");

const FLAGS = [
  "STUDENT_COMMUNITY_ENABLED",
  "COMMUNITY_POSTS_ENABLED",
  "COMMUNITY_SAVED_POSTS_ENABLED",
  "COMMUNITY_EDUCATIONAL_CONTENT_ENABLED",
  "COMMUNITY_INTERACTIONS_ENABLED",
  "COMMUNITY_VIDEOS_ENABLED"
];

const BASE = "/api/community/saved-posts";

async function withApi(run) {
  const previous = Object.fromEntries(
    FLAGS.map(flag => [flag, process.env[flag]])
  );

  for (const flag of FLAGS) {
    process.env[flag] = "true";
  }

  const calls = [];
  let databaseError = null;

  const query = async (sql, parameters) => {
    calls.push({ sql, parameters });

    if (databaseError) {
      throw databaseError;
    }

    let result;

    if (sql.includes("community_saved_posts_list(")) {
      result = {
        posts: [],
        hasMore: false,
        nextCursor: null
      };
    } else if (
      sql.includes("community_saved_posts_set(")
    ) {
      result = {
        postId: parameters[1],
        saved: parameters[2]
      };
    } else if (
      sql.includes("community_saved_posts_batch_status(")
    ) {
      result = {
        statuses: {
          [parameters[1][0]]: true
        }
      };
    } else if (
      sql.includes("community_saved_posts_status(")
    ) {
      result = {
        postId: parameters[1],
        saved: true
      };
    } else {
      throw new Error("Unexpected database operation.");
    }

    return { rows: [{ result }] };
  };

  // Synthetic authentication for isolated HTTP tests.
  const protect = (req, res, next) => {
    const role = req.get("x-test-role");

    if (!role) {
      return res.status(401).json({
        success: false
      });
    }

    req.user = {
      userId: "101",
      role,
      verificationRequired:
        req.get("x-test-unverified") === "true"
    };

    next();
  };

  const app = express();

  app.use(express.json());

  app.use(
    "/api/community",
    createCommunitySavedPostRoutes({
      query,
      protect
    })
  );

  let server;

  try {
    server = await new Promise(resolve => {
      const instance = app.listen(
        0,
        "127.0.0.1",
        () => resolve(instance)
      );
    });

    const origin =
      `http://127.0.0.1:${server.address().port}`;

    async function request(path, options = {}) {
      const {
        role = "student",
        method = "GET",
        body,
        headers = {}
      } = options;

      const response = await fetch(origin + path, {
        method,
        headers: {
          ...(role ? { "x-test-role": role } : {}),
          ...(body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
          ...headers
        },
        ...(body !== undefined
          ? { body: JSON.stringify(body) }
          : {})
      });

      return {
        status: response.status,
        headers: response.headers,
        body: await response.json()
      };
    }

    await run({
      request,
      calls,
      setError(code) {
        databaseError = Object.assign(
          new Error("Private database details"),
          { code }
        );
      }
    });
  } finally {
    if (server) {
      server.closeAllConnections();

      await new Promise(resolve =>
        server.close(resolve)
      );
    }

    for (const flag of FLAGS) {
      if (previous[flag] === undefined) {
        delete process.env[flag];
      } else {
        process.env[flag] = previous[flag];
      }
    }
  }
}

const operations = [
  ["list", BASE, "GET", undefined],
  ["save", BASE + "/10", "PUT", { saved: true }],
  ["unsave", BASE + "/10", "PUT", { saved: false }],
  ["status", BASE + "/10/status", "GET", undefined],
  [
    "batch status",
    BASE + "/batch-status",
    "POST",
    { postIds: ["10"] }
  ]
];

for (const role of ["student", "tutor"]) {
  for (const [name, path, method, body] of operations) {
    test(`${role} can access ${name}`, async () => {
      await withApi(async ({ request, calls }) => {
        const result = await request(path, {
          role, method, body
        });

        assert.equal(result.status, 200);
        assert.equal(result.body.success, true);
        assert.equal(result.body.enabled, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].parameters[0], "101");

        assert.equal(
          result.headers.get("cache-control"),
          "private, no-store"
        );

        assert.equal(
          result.headers.get("x-content-type-options"),
          "nosniff"
        );
      });
    });
  }
}

for (const [name, path, method, body] of operations) {
  test(`Unauthenticated ${name} denied`, async () => {
    await withApi(async ({ request, calls }) => {
      const result = await request(path, {
        role: null, method, body
      });

      assert.equal(result.status, 401);
      assert.equal(calls.length, 0);
    });
  });

  test(`Administrator ${name} denied`, async () => {
    await withApi(async ({ request, calls }) => {
      const result = await request(path, {
        role: "admin", method, body
      });

      assert.equal(result.status, 403);
      assert.equal(calls.length, 0);
    });
  });

  test(`Unverified account ${name} denied`, async () => {
    await withApi(async ({ request, calls }) => {
      const result = await request(path, {
        method,
        body,
        headers: {
          "x-test-unverified": "true"
        }
      });

      assert.equal(result.status, 403);
      assert.equal(calls.length, 0);
    });
  });

  test(`Disabled feature ${name} denied`, async () => {
    await withApi(async ({ request, calls }) => {
      process.env.COMMUNITY_SAVED_POSTS_ENABLED =
        "false";

      const result = await request(path, {
        method, body
      });

      assert.equal(result.status, 503);
      assert.equal(result.body.enabled, false);
      assert.equal(calls.length, 0);
    });
  });
}

const invalidRequests = [
  ["Invalid limit", BASE + "?limit=21", {}],
  ["Invalid filter", BASE + "?postType=unknown", {}],
  ["Incomplete cursor", BASE + "?beforeId=10", {}],
  ["Injected actor", BASE + "?actorId=999", {}],
  ["Invalid post ID", BASE + "/invalid/status", {}],
  [
    "Invalid save state",
    BASE + "/10",
    { method: "PUT", body: { saved: "true" } }
  ],
  [
    "Injected body actor",
    BASE + "/10",
    {
      method: "PUT",
      body: { saved: true, actorId: "999" }
    }
  ],
  [
    "Unexpected write query",
    BASE + "/10?actorId=999",
    { method: "PUT", body: { saved: true } }
  ],
  [
    "Empty batch",
    BASE + "/batch-status",
    { method: "POST", body: { postIds: [] } }
  ],
  [
    "Oversized batch",
    BASE + "/batch-status",
    {
      method: "POST",
      body: {
        postIds: Array.from(
          { length: 51 },
          (_, i) => String(i + 1)
        )
      }
    }
  ]
];

for (const [name, path, options] of invalidRequests) {
  test(name, async () => {
    await withApi(async ({ request, calls }) => {
      const result = await request(path, options);

      assert.equal(result.status, 400);
      assert.equal(calls.length, 0);
    });
  });
}

test("Non-JSON write rejected", async () => {
  await withApi(async ({ request, calls }) => {
    const result = await request(BASE + "/10", {
      method: "PUT",
      body: { saved: true },
      headers: {
        "Content-Type": "text/plain"
      }
    });

    assert.equal(result.status, 415);
    assert.equal(calls.length, 0);
  });
});

for (const [code, status] of [
  ["P0404", 404],
  ["P0429", 429],
  ["42501", 403],
  ["22023", 400],
  ["22007", 400],
  ["22008", 400],
  ["22P02", 400],
  ["ECONNREFUSED", 503]
]) {
  test(`Database error ${code} handled safely`, async () => {
    await withApi(async ({ request, setError }) => {
      setError(code);

      const result = await request(BASE);

      assert.equal(result.status, status);
      assert.equal(result.body.success, false);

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
  });
}

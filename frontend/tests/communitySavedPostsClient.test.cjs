const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "../src/lib/communitySavedPostsClient.js"
  ),
  "utf8"
).replace(/^export /gm, "");

const flags = {
  NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED: "true",
  NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED: "true",
  NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED: "true",
  NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED: "true",
  NEXT_PUBLIC_COMMUNITY_SAVED_POSTS_ENABLED: "true"
};

function setup(response = {}, options = {}) {
  const calls = [];
  const events = [];

  const load = new Function(
    "process",
    "fetch",
    "window",
    "CustomEvent",
    source + `
      return {
        SAVED_POSTS_ENABLED,
        SAVED_POSTS_CHANGED,
        validSavedPostId,
        getSavedPostStatuses,
        setSavedPost,
        listSavedPosts,
        notifySavedPostChanged
      };
    `
  );

  const api = load(
    { env: { ...flags, ...options.flags } },
    async (url, init) => {
      calls.push({ url, init });

      return {
        ok: !options.status || options.status === 200,
        status: options.status || 200,
        json: async () => ({
          success: true,
          enabled: true,
          ...response
        })
      };
    },
    {
      dispatchEvent(event) {
        events.push(event);
      }
    },
    class CustomEvent {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    }
  );

  return { api, calls, events };
}

test("valid identifiers are accepted", () => {
  const { api } = setup();

  for (const id of [
    "1",
    "100",
    "9223372036854775807"
  ]) {
    assert.equal(api.validSavedPostId(id), true);
  }
});

for (const id of [
  "",
  "0",
  "-1",
  "01",
  "1.5",
  "9223372036854775808",
  10,
  null,
  undefined,
  "1 OR 1=1"
]) {
  test(`invalid identifier rejected: ${id}`, () => {
    const { api } = setup();

    assert.equal(api.validSavedPostId(id), false);
  });
}

test("batch status deduplicates identifiers", async () => {
  const { api, calls } = setup({
    statuses: { "10": true, "20": false }
  });

  assert.deepEqual(
    await api.getSavedPostStatuses(["10", "10", "20"]),
    { "10": true, "20": false }
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "POST");

  assert.deepEqual(
    JSON.parse(calls[0].init.body),
    { postIds: ["10", "20"] }
  );
});

test("empty batch avoids network request", async () => {
  const { api, calls } = setup();

  assert.deepEqual(
    await api.getSavedPostStatuses([]),
    {}
  );

  assert.equal(calls.length, 0);
});

test("inaccessible posts remain omitted", async () => {
  const { api } = setup({
    statuses: { "10": true }
  });

  const result = await api.getSavedPostStatuses([
    "10", "20"
  ]);

  assert.equal(Object.hasOwn(result, "20"), false);
});

test("batch exceeding 50 identifiers is rejected", async () => {
  const { api, calls } = setup();

  await assert.rejects(
    api.getSavedPostStatuses(
      Array.from({ length: 51 }, (_, i) => String(i + 1))
    ),
    TypeError
  );

  assert.equal(calls.length, 0);
});

test("unexpected response identifiers are rejected", async () => {
  const { api } = setup({
    statuses: { "99": true }
  });

  await assert.rejects(
    api.getSavedPostStatuses(["10"])
  );
});

test("nonboolean bookmark statuses are rejected", async () => {
  const { api } = setup({
    statuses: { "10": "true" }
  });

  await assert.rejects(
    api.getSavedPostStatuses(["10"])
  );
});

for (const saved of [true, false]) {
  test(`server-confirmed bookmark state: ${saved}`, async () => {
    const { api, calls } = setup({
      postId: "10",
      saved
    });

    assert.deepEqual(
      await api.setSavedPost("10", saved),
      { postId: "10", saved }
    );

    assert.equal(calls[0].init.method, "PUT");

    assert.equal(
      calls[0].url,
      "/api/community/saved-posts/10"
    );

    assert.deepEqual(
      JSON.parse(calls[0].init.body),
      { saved }
    );

    assert.equal(calls[0].init.cache, "no-store");
    assert.equal(calls[0].init.credentials, "same-origin");
    assert.equal(calls[0].init.redirect, "error");
  });
}

test("incorrect mutation response is rejected", async () => {
  const { api } = setup({
    postId: "10",
    saved: false
  });

  await assert.rejects(
    api.setSavedPost("10", true)
  );
});

test("invalid mutation input avoids network request", async () => {
  const { api, calls } = setup();

  await assert.rejects(
    api.setSavedPost("10", "true"),
    TypeError
  );

  assert.equal(calls.length, 0);
});

for (const postType of [
  "text", "question", "resource", "video"
]) {
  test(`saved collection filter: ${postType}`, async () => {
    const { api, calls } = setup({
      posts: [],
      hasMore: false,
      nextCursor: null
    });

    await api.listSavedPosts({ postType });

    const url = new URL(
      calls[0].url,
      "https://example.test"
    );

    assert.equal(
      url.searchParams.get("postType"),
      postType
    );
  });
}

test("pagination preserves timestamp precision", async () => {
  const { api, calls } = setup({
    posts: [],
    hasMore: false,
    nextCursor: null
  });

  const savedAt = "2026-12-16T08:00:00.123456+00:00";

  await api.listSavedPosts({
    cursor: {
      postId: "10",
      savedAt
    }
  });

  const url = new URL(
    calls[0].url,
    "https://example.test"
  );

  assert.equal(url.searchParams.get("beforeId"), "10");

  assert.equal(
    url.searchParams.get("beforeSavedAt"),
    savedAt
  );
});

test("invalid filter is rejected", async () => {
  const { api, calls } = setup();

  await assert.rejects(
    api.listSavedPosts({ postType: "unknown" }),
    TypeError
  );

  assert.equal(calls.length, 0);
});

test("invalid page limit is rejected", async () => {
  const { api, calls } = setup();

  await assert.rejects(
    api.listSavedPosts({ limit: 21 }),
    TypeError
  );

  assert.equal(calls.length, 0);
});

for (const status of [401, 403, 404, 429, 503]) {
  test(`HTTP ${status} is handled safely`, async () => {
    const { api } = setup({}, { status });

    await assert.rejects(
      api.setSavedPost("10", true),
      error => error.status === status
    );
  });
}

for (const flag of Object.keys(flags)) {
  test(`disabled feature flag: ${flag}`, async () => {
    const { api, calls } = setup({}, {
      flags: { [flag]: "false" }
    });

    assert.equal(api.SAVED_POSTS_ENABLED, false);

    await assert.rejects(
      api.setSavedPost("10", true)
    );

    assert.equal(calls.length, 0);
  });
}

test("abort signal is forwarded", async () => {
  const { api, calls } = setup({
    statuses: { "10": false }
  });

  const controller = new AbortController();

  await api.getSavedPostStatuses(
    ["10"],
    { signal: controller.signal }
  );

  assert.equal(
    calls[0].init.signal,
    controller.signal
  );
});

test("bookmark change event is account scoped", () => {
  const { api, events } = setup();

  api.notifySavedPostChanged("20", "10", true);

  assert.equal(events.length, 1);

  assert.equal(
    events[0].type,
    "tulinkup:saved-posts-changed"
  );

  assert.deepEqual(events[0].detail, {
    viewerId: "20",
    postId: "10",
    saved: true
  });
});

test("invalid change events are ignored", () => {
  const { api, events } = setup();

  api.notifySavedPostChanged("", "10", true);
  api.notifySavedPostChanged("20", "0", true);
  api.notifySavedPostChanged("20", "10", "true");

  assert.equal(events.length, 0);
});

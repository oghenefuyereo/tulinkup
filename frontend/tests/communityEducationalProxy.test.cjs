"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  "src/lib/communityEducationalProxy.js",
  "utf8"
)
  .replace(/^import .*;\s*$/gm, "")
  .replace("export async function", "async function");

const context = vm.createContext({
  URL,
  URLSearchParams,
  TextDecoder,
  AbortSignal,
  setTimeout,
  clearTimeout,
  process,
  console
});

vm.runInContext(source + `
  globalThis.api = {
    validateEducationalPost,
    validateResolution,
    validateResourceUrl,
    validateQuery,
    mapEducationalResponse
  };
`, context);

const api = context.api;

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
  resourceUrl: "https://developer.mozilla.org/en-US/docs/Web/JavaScript"
};

const now = "2026-12-14T20:00:00.123456Z";

function post(overrides = {}) {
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
    isOwner: true,
    ...overrides
  };
}

function mapFeed(posts, query = "") {
  return api.mapEducationalResponse(
    {
      success: true,
      posts,
      hasMore: false,
      nextCursor: null
    },
    "GET",
    null,
    false,
    new URLSearchParams(query),
    null
  );
}

test("valid question accepted", () => {
  assert.equal(
    api.validateEducationalPost(question).postType,
    "question"
  );
});

test("valid resource accepted", () => {
  assert.equal(
    api.validateEducationalPost(resource).resourceUrl,
    resource.resourceUrl
  );
});

test("legacy text post accepted", () => {
  assert.equal(
    api.validateEducationalPost({
      content: "Hello students",
      visibility: "followers"
    }).postType,
    "text"
  );
});

test("missing title rejected", () => {
  assert.throws(() =>
    api.validateEducationalPost({
      ...question,
      title: ""
    })
  );
});

test("author impersonation rejected", () => {
  assert.throws(() =>
    api.validateEducationalPost({
      ...question,
      authorId: "99"
    })
  );
});

test("invalid subject rejected", () => {
  assert.throws(() =>
    api.validateEducationalPost({
      ...question,
      subject: "a".repeat(101)
    })
  );
});

for (const url of [
  "http://example.com",
  "javascript:alert(1)",
  "https://localhost",
  "https://127.0.0.1",
  "https://example.com:8080",
  "https://user@example.com",
  "https://server.internal"
]) {
  test(`unsafe resource URL rejected: ${url}`, () => {
    assert.throws(() =>
      api.validateResourceUrl(url)
    );
  });
}

test("question filter preserved", () => {
  const result = api.validateQuery(
    new URLSearchParams("postType=question&limit=10")
  );

  assert.equal(
    new URLSearchParams(result).get("postType"),
    "question"
  );
});

test("resource filter preserved", () => {
  const result = api.validateQuery(
    new URLSearchParams("postType=resource")
  );

  assert.equal(
    new URLSearchParams(result).get("postType"),
    "resource"
  );
});

test("duplicate filters rejected", () => {
  assert.throws(() =>
    api.validateQuery(
      new URLSearchParams(
        "postType=question&postType=resource"
      )
    )
  );
});

test("accepted answer preserves bigint precision", () => {
  assert.equal(
    api.validateResolution({
      questionStatus: "resolved",
      acceptedAnswerId: "9223372036854775807"
    }).acceptedAnswerId,
    "9223372036854775807"
  );
});

test("open question cannot retain answer", () => {
  assert.throws(() =>
    api.validateResolution({
      questionStatus: "open",
      acceptedAnswerId: "30"
    })
  );
});

test("question feed maps educational fields", () => {
  const result = mapFeed(
    [post()],
    "postType=question"
  );

  assert.equal(result.posts[0].title, question.title);
  assert.equal(result.posts[0].postType, "question");
  assert.equal(result.posts[0].questionStatus, "open");
});

test("resource feed maps HTTPS link", () => {
  const result = mapFeed([
    post({
      ...resource,
      questionStatus: null
    })
  ], "postType=resource");

  assert.equal(
    result.posts[0].resourceUrl,
    resource.resourceUrl
  );
});

test("private response fields removed", () => {
  const result = mapFeed([
    post({
      email: "private@example.com",
      passwordHash: "private"
    })
  ]);

  assert.equal(result.posts[0].email, undefined);
  assert.equal(result.posts[0].passwordHash, undefined);
});

test("incorrect feed type rejected", () => {
  assert.throws(() =>
    mapFeed([post()], "postType=resource")
  );
});

test("duplicate posts rejected", () => {
  assert.throws(() =>
    mapFeed([post(), post()])
  );
});

test("invalid question state rejected", () => {
  assert.throws(() =>
    mapFeed([
      post({ acceptedAnswerId: "30" })
    ])
  );
});

test("resolved question can hide unavailable answer", () => {
  const result = mapFeed([
    post({
      questionStatus: "resolved",
      resolvedAt: now
    })
  ]);

  assert.equal(
    result.posts[0].acceptedAnswerId,
    null
  );
});

test("accepted answer response validated", () => {
  const result = api.mapEducationalResponse(
    {
      success: true,
      postId: "20",
      questionStatus: "resolved",
      acceptedAnswerId: "30",
      resolvedAt: now
    },
    "PATCH",
    "20",
    true,
    new URLSearchParams(),
    {
      questionStatus: "resolved",
      acceptedAnswerId: "30"
    }
  );

  assert.equal(result.acceptedAnswerId, "30");
});

test("unexpected accepted answer rejected", () => {
  assert.throws(() =>
    api.mapEducationalResponse(
      {
        success: true,
        postId: "20",
        questionStatus: "resolved",
        acceptedAnswerId: "99",
        resolvedAt: now
      },
      "PATCH",
      "20",
      true,
      new URLSearchParams(),
      {
        questionStatus: "resolved",
        acceptedAnswerId: "30"
      }
    )
  );
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "../src/lib/communityInteractionProxy.js"
  ),
  "utf8"
)
.replace(/^import .*;\s*$/gm, "")
.replace("export async function", "async function");

const context = vm.createContext({
  TextDecoder,
  URL,
  URLSearchParams,
  setTimeout,
  clearTimeout,
  process: {
    env: {
      NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED: "true",
      NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED: "true"
    }
  }
});

vm.runInContext(source, context);

const map = context.mapInteractionResponse;
const readBody = context.readBody;

const date = "2026-12-14T19:00:00.123456Z";

function summary() {
  return {
    success: true,
    postId: "10",
    reactionCount: 1,
    reactions: { like: 1 },
    myReaction: "like",
    commentCount: 1,
    privateEmail: "private@example.test"
  };
}

function comment() {
  return {
    commentId: "20",
    authorId: "30",
    authorName: "Test Student",
    parentCommentId: null,
    content: "Educational comment",
    createdAt: date,
    editedAt: null,
    isOwner: false,
    replyCount: 0,
    privateEmail: "private@example.test"
  };
}

function page() {
  return {
    success: true,
    postId: "10",
    comments: [comment()],
    hasMore: false,
    nextCursor: null
  };
}

function run(
  value,
  resource = "interactions",
  method = "GET",
  id = null,
  query = "",
  input = null
) {
  return map(
    value, "10", resource, method,
    id, new URLSearchParams(query), input
  );
}

test("summary excludes private fields", () => {
  const result = run(summary());
  assert.equal(result.reactionCount, 1);
  assert.equal(result.privateEmail, undefined);
});

test("incorrect post identity rejected", () => {
  assert.throws(() => run({
    ...summary(), postId: "11"
  }));
});

test("inconsistent reaction count rejected", () => {
  assert.throws(() => run({
    ...summary(), reactionCount: 2
  }));
});

test("unknown reaction rejected", () => {
  assert.throws(() => run({
    ...summary(), reactions: { unknown: 1 }
  }));
});

test("negative reaction count rejected", () => {
  assert.throws(() => run({
    ...summary(), reactions: { like: -1 }
  }));
});

test("invalid comment count rejected", () => {
  assert.throws(() => run({
    ...summary(), commentCount: -1
  }));
});

test("inconsistent selected reaction rejected", () => {
  assert.throws(() => run({
    ...summary(), myReaction: "love"
  }));
});

test("reaction mutation matches requested type", () => {
  assert.throws(() => run(
    summary(), "reaction", "PUT", null, "",
    { reactionType: "love" }
  ));
});

test("reaction removal requires null selection", () => {
  assert.throws(() => run(
    summary(), "reaction", "DELETE"
  ));
});

test("comment page strips private fields", () => {
  const result = run(page(), "comments");
  assert.equal(result.comments.length, 1);
  assert.equal(
    result.comments[0].privateEmail,
    undefined
  );
});

test("duplicate comments rejected", () => {
  assert.throws(() => run({
    ...page(), comments: [comment(), comment()]
  }, "comments"));
});

test("null comment rejected", () => {
  assert.throws(() => run({
    ...page(), comments: [null]
  }, "comments"));
});

test("oversized comment page rejected", () => {
  assert.throws(() => run({
    ...page(),
    comments: [
      comment(),
      { ...comment(), commentId: "21" }
    ]
  }, "comments", "GET", null, "limit=1"));
});

test("incorrect parent comment rejected", () => {
  assert.throws(() => run(
    page(), "comments", "GET", null,
    "parentCommentId=99"
  ));
});

test("incorrect pagination cursor rejected", () => {
  assert.throws(() => run({
    ...page(),
    hasMore: true,
    nextCursor: {
      commentId: "99",
      createdAt: date
    }
  }, "comments"));
});

test("valid cursor preserves timestamp precision", () => {
  const result = run({
    ...page(),
    hasMore: true,
    nextCursor: {
      commentId: "20",
      createdAt: date
    }
  }, "comments");

  assert.equal(result.nextCursor.createdAt, date);
});

test("comment creation validates parent identity", () => {
  assert.throws(() => run({
    success: true,
    postId: "10",
    commentId: "20",
    parentCommentId: "99",
    createdAt: date,
    summary: summary()
  }, "comments", "POST", null, "", {
    parentCommentId: null
  }));
});

test("comment edit validates comment identity", () => {
  assert.throws(() => run({
    success: true,
    postId: "10",
    commentId: "21",
    editedAt: date
  }, "comments", "PATCH", "20"));
});

test("comment deletion requires confirmation", () => {
  assert.throws(() => run({
    success: true,
    postId: "10",
    commentId: "20",
    deleted: false,
    summary: summary()
  }, "comments", "DELETE", "20"));
});

test("empty request body accepted", async () => {
  assert.equal(await readBody({ body: null }), "");
});

test("valid request body accepted", async () => {
  assert.equal(
    await readBody(new Response("hello")),
    "hello"
  );
});

test("oversized body rejected", async () => {
  await assert.rejects(
    readBody(new Response("hello"), 4),
    /too large/
  );
});

test("stalled body rejected by timeout", async () => {
  const stream = new ReadableStream({
    pull() {
      return new Promise(() => {});
    }
  });

  await assert.rejects(
    readBody({ body: stream }, 1024, 25),
    /timed out/
  );
});

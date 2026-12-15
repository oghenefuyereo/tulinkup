"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCommunityInteractionController
} = require("../src/controllers/communityInteractionController");

const date = "2026-12-14T12:00:00.123456Z";

function summary(overrides = {}) {
  return {
    postId: "20",
    reactionCount: 0,
    reactions: {},
    myReaction: null,
    commentCount: 0,
    ...overrides
  };
}

function setup(overrides = {}, enabled = true) {
  const calls = [];

  const service = {
    async getSummary(...args) {
      calls.push(args);
      return summary();
    },

    async setReaction(actor, post, body) {
      calls.push([actor, post, body]);

      return summary({
        reactionCount: 1,
        reactions: { [body.reactionType]: 1 },
        myReaction: body.reactionType
      });
    },

    async removeReaction() {
      return summary();
    },

    async listComments() {
      return {
        postId: "20",
        comments: [{
          commentId: "30",
          authorId: "2",
          authorName: "Test Student",
          parentCommentId: null,
          content: "Educational comment",
          createdAt: date,
          editedAt: null,
          isOwner: true,
          replyCount: 0,
          privateEmail: "hidden@example.com"
        }],
        hasMore: false,
        nextCursor: null
      };
    },

    async createComment(actor, post, body) {
      return {
        postId: post,
        commentId: "30",
        parentCommentId: body.parentCommentId,
        createdAt: date,
        summary: summary({ commentCount: 1 })
      };
    },

    async updateComment() {
      return {
        postId: "20",
        commentId: "30",
        editedAt: date
      };
    },

    async deleteComment() {
      return {
        postId: "20",
        commentId: "30",
        deleted: true,
        summary: summary()
      };
    },

    ...overrides
  };

  const controller =
    createCommunityInteractionController({
      service,
      enabled: () => enabled
    });

  async function run(method, overrides = {}) {
    const req = {
      user: {
        userId: "1",
        role: "student",
        verificationRequired: false
      },
      params: {
        postId: "20",
        commentId: "30"
      },
      query: {},
      body: undefined,
      is: type => type === "application/json",
      ...overrides
    };

    const res = {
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

    await controller[method](req, res);

    return res;
  }

  return { run, calls };
}

test("disabled feature returns 404", async () => {
  const { run } = setup({}, false);
  assert.equal(
    (await run("getSummary")).statusCode, 404
  );
});

test("authentication required", async () => {
  const { run } = setup();

  assert.equal(
    (await run("getSummary", {
      user: null
    })).statusCode,
    401
  );
});

test("administrators cannot use community interactions", async () => {
  const { run } = setup();

  assert.equal(
    (await run("getSummary", {
      user: { userId: "1", role: "admin" }
    })).statusCode,
    403
  );
});

test("unverified student rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("getSummary", {
      user: {
        userId: "1",
        role: "student",
        verificationRequired: true
      }
    })).statusCode,
    403
  );
});

test("summary uses authenticated actor", async () => {
  const { run, calls } = setup();
  const res = await run("getSummary");

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls[0], ["1", "20"]);
  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );
});

test("invalid post identifier rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("getSummary", {
      params: { postId: "0" }
    })).statusCode,
    400
  );
});

test("unexpected query rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("getSummary", {
      query: { actorId: "99" }
    })).statusCode,
    400
  );
});

test("all six reactions accepted", async () => {
  const { run } = setup();

  for (const reactionType of [
    "like", "love", "well_done",
    "insightful", "celebrate",
    "thought_provoking"
  ]) {
    const res = await run("setReaction", {
      body: { reactionType }
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.myReaction, reactionType);
  }
});

test("invalid reaction rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("setReaction", {
      body: { reactionType: "invalid" }
    })).statusCode,
    400
  );
});

test("actor impersonation rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("setReaction", {
      body: {
        reactionType: "like",
        userId: "99"
      }
    })).statusCode,
    400
  );
});

test("JSON content type required", async () => {
  const { run } = setup();

  assert.equal(
    (await run("setReaction", {
      body: { reactionType: "like" },
      is: () => false
    })).statusCode,
    400
  );
});

test("remove reaction accepts empty body", async () => {
  const { run } = setup();

  assert.equal(
    (await run("removeReaction")).statusCode,
    200
  );
});

test("remove reaction rejects unexpected body", async () => {
  const { run } = setup();

  assert.equal(
    (await run("removeReaction", {
      body: { userId: "2" }
    })).statusCode,
    400
  );
});

test("comment ownership derived from actor", async () => {
  const { run } = setup();
  const res = await run("listComments");

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.comments[0].isOwner, false);
  assert.equal(
    res.body.comments[0].privateEmail,
    undefined
  );
});

test("invalid pagination rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("listComments", {
      query: { limit: "21" }
    })).statusCode,
    400
  );
});

test("create comment returns 201", async () => {
  const { run } = setup();

  const res = await run("createComment", {
    body: { content: "Educational comment" }
  });

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.commentId, "30");
  assert.equal(res.body.parentCommentId, null);
});

test("create reply preserves parent identifier", async () => {
  const { run } = setup();

  const res = await run("createComment", {
    body: {
      content: "Educational reply",
      parentCommentId: "25"
    }
  });

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.parentCommentId, "25");
});

test("empty comment rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("createComment", {
      body: { content: " " }
    })).statusCode,
    400
  );
});

test("oversized comment rejected", async () => {
  const { run } = setup();

  assert.equal(
    (await run("createComment", {
      body: { content: "a".repeat(2001) }
    })).statusCode,
    400
  );
});

test("update comment succeeds", async () => {
  const { run } = setup();

  assert.equal(
    (await run("updateComment", {
      body: { content: "Updated comment" }
    })).statusCode,
    200
  );
});

test("update cannot change parent", async () => {
  const { run } = setup();

  assert.equal(
    (await run("updateComment", {
      body: {
        content: "Updated comment",
        parentCommentId: "99"
      }
    })).statusCode,
    400
  );
});

test("delete comment succeeds", async () => {
  const { run } = setup();
  const res = await run("deleteComment");

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deleted, true);
});

for (const [code, status] of [
  ["P0404", 404],
  ["P0429", 429],
  ["42501", 403],
  ["22023", 400]
]) {
  test(`database error ${code} maps to ${status}`, async () => {
    const { run } = setup({
      async getSummary() {
        throw Object.assign(
          new Error("Internal database information"),
          { code }
        );
      }
    });

    const res = await run("getSummary");

    assert.equal(res.statusCode, status);
    assert.equal(
      JSON.stringify(res.body).includes("Internal database"),
      false
    );

    if (status === 429) {
      assert.equal(res.headers["Retry-After"], "60");
    }
  });
}

test("inconsistent summary rejected", async () => {
  const { run } = setup({
    async getSummary() {
      return summary({ reactionCount: 99 });
    }
  });

  assert.equal(
    (await run("getSummary")).statusCode,
    503
  );
});

test("unexpected database error safely handled", async () => {
  const { run } = setup({
    async getSummary() {
      throw new Error("Sensitive connection details");
    }
  });

  const res = await run("getSummary");

  assert.equal(res.statusCode, 503);

  assert.equal(
    JSON.stringify(res.body).includes("Sensitive"),
    false
  );
});

test("reaction request rate limit enforced", async () => {
  const { run } = setup();

  const originalNow = Date.now;
  Date.now = () => 1800000000000;

  try {
    for (let i = 0; i < 30; i++) {
      const res = await run("setReaction", {
        body: { reactionType: "like" }
      });

      assert.equal(res.statusCode, 200);
    }

    const res = await run("setReaction", {
      body: { reactionType: "like" }
    });

    assert.equal(res.statusCode, 429);
    assert.equal(res.headers["Retry-After"], "60");
  } finally {
    Date.now = originalNow;
  }
});


const verifiedTutor = {
  userId: "1",
  role: "tutor",
  verificationRequired: false
};

for (const [method, body, expected] of [
  ["getSummary", undefined, 200],
  ["setReaction", { reactionType: "like" }, 200],
  ["removeReaction", undefined, 200],
  ["listComments", undefined, 200],
  ["createComment", { content: "Tutor comment" }, 201],
  ["createComment", {
    content: "Tutor reply",
    parentCommentId: "25"
  }, 201],
  ["updateComment", { content: "Updated comment" }, 200],
  ["deleteComment", undefined, 200]
]) {
  test(`verified tutor can ${method}`, async () => {
    const { run } = setup();

    const res = await run(method, {
      user: verifiedTutor,
      body
    });

    assert.equal(res.statusCode, expected);
  });
}

test("unverified tutor interactions are denied", async () => {
  const { run, calls } = setup();

  const res = await run("getSummary", {
    user: {
      ...verifiedTutor,
      verificationRequired: true
    }
  });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("database tutor interaction denial returns 403", async () => {
  const { run } = setup({
    async getSummary() {
      throw Object.assign(
        new Error("Community access denied"),
        { code: "42501" }
      );
    }
  });

  const res = await run("getSummary", {
    user: verifiedTutor
  });

  assert.equal(res.statusCode, 403);
});

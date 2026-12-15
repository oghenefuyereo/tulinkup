"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  mapFollowState,
  parseListQuery,
  parseAction,
  createStudentCommunityFollowService
} = require("../src/services/studentCommunityFollowService");

const {
  createStudentCommunityFollowController
} = require("../src/controllers/studentCommunityFollowController");

const student = {
  userId: "43",
  displayName: "Test Learner",
  role: "student",
  privateAccount: true,
  incomingStatus: "pending",
  outgoingStatus: "none",
  canFollow: true,
  canAccept: true
};

function listResult() {
  return {
    rows: [{
      result: {
        students: [student],
        counts: {
          requests: 1,
          sent: 0,
          followers: 0,
          following: 0
        },
        page: 1,
        hasMore: false
      }
    }]
  };
}

function response() {
  return {
    statusCode: 200,
    headers: {},

    set(name, value) {
      this.headers[name] = value;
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

test("uses safe follow-list defaults", () => {
  assert.deepEqual(parseListQuery(), {
    kind: "requests",
    page: 1
  });
});

test("rejects invalid list filters and pagination", () => {
  for (const value of [
    { kind: "unknown" },
    { kind: ["requests"] },
    { page: "0" },
    { page: "1001" },
    { userId: "99" }
  ]) {
    assert.throws(
      () => parseListQuery(value),
      TypeError
    );
  }
});

test("accepts all six supported follow actions", () => {
  for (const action of [
    "request",
    "cancel",
    "accept",
    "decline",
    "unfollow",
    "remove_follower"
  ]) {
    assert.deepEqual(
      parseAction({ otherUserId: "43", action }),
      { otherUserId: "43", action }
    );
  }
});

test("rejects invalid actions and identity overrides", () => {
  for (const input of [
    { otherUserId: "43", action: "approve_all" },
    { otherUserId: 43, action: "request" },
    { otherUserId: "0", action: "request" },
    {
      otherUserId: "43",
      action: "request",
      actorId: "99"
    }
  ]) {
    assert.throws(() => parseAction(input), TypeError);
  }
});

test("rejects inconsistent relationship states", () => {
  assert.throws(() => mapFollowState({
    ...student,
    outgoingStatus: "accepted",
    canFollow: true
  }));
});

test("retrieves only the authenticated user's follow lists", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_list_follows/);
        assert.deepEqual(params, ["42", "requests", 1]);

        const result = listResult();

        result.rows[0].result.students[0] = {
          ...student,
          email: "private@example.com"
        };

        return result;
      }
    }
  });

  const result = await service.list("42");

  assert.equal(result.counts.requests, 1);
  assert.equal("email" in result.students[0], false);
});

test("rejects invalid relationship counts", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query() {
        const result = listResult();

        result.rows[0].result.counts.requests = -1;

        return result;
      }
    }
  });

  await assert.rejects(() => service.list("42"));
});

test("creates an outgoing follow request", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_follow_action/);
        assert.deepEqual(params, ["42", "43", "request"]);

        return {
          rows: [{
            result: {
              followerId: "42",
              followedId: "43",
              status: "pending"
            }
          }]
        };
      }
    }
  });

  const result = await service.act("42", {
    otherUserId: "43",
    action: "request"
  });

  assert.equal(result.status, "pending");
});

test("acceptance preserves the incoming follow direction", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query(sql, params) {
        assert.deepEqual(params, ["42", "43", "accept"]);

        return {
          rows: [{
            result: {
              followerId: "43",
              followedId: "42",
              status: "accepted"
            }
          }]
        };
      }
    }
  });

  const result = await service.act("42", {
    otherUserId: "43",
    action: "accept"
  });

  assert.equal(result.followerId, "43");
  assert.equal(result.followedId, "42");
});

test("prevents self-follow before querying the database", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query() {
        assert.fail("Database should not be queried.");
      }
    }
  });

  await assert.rejects(
    () => service.act("42", {
      otherUserId: "42",
      action: "request"
    }),
    TypeError
  );
});

test("blocks administrator access", async () => {
  const controller =
    createStudentCommunityFollowController({
      enabled: () => true,
      follows: {}
    });

  const res = response();

  await controller.list({
    user: { role: "admin", userId: 42 }
  }, res);

  assert.equal(res.statusCode, 403);
});

test("disabled Community blocks relationship changes", async () => {
  const controller =
    createStudentCommunityFollowController({
      enabled: () => false,
      follows: {}
    });

  const res = response();

  await controller.act({
    user: { role: "student", userId: 42 },
    body: { otherUserId: "43", action: "request" }
  }, res);

  assert.equal(res.statusCode, 503);
});

test("controller derives actor from the authenticated session", async () => {
  const controller =
    createStudentCommunityFollowController({
      enabled: () => true,
      follows: {
        async act(id, input) {
          assert.equal(id, 42);
          assert.equal(input.otherUserId, "43");

          return {
            followerId: "42",
            followedId: "43",
            status: "pending"
          };
        }
      }
    });

  const res = response();

  await controller.act({
    user: { role: "student", userId: 42 },
    body: { otherUserId: "43", action: "request" }
  }, res);

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );

  assert.equal(res.body.relationship.status, "pending");
});

test("maps follow errors without exposing database details", async () => {
  for (const [code, expected] of [
    ["42501", 403],
    ["P0409", 409],
    ["P0429", 429],
    ["22023", 400],
    ["XX000", 503]
  ]) {
    const controller =
      createStudentCommunityFollowController({
        enabled: () => true,
        follows: {
          async act() {
            const error = new Error("Private database detail");
            error.code = code;
            throw error;
          }
        }
      });

    const res = response();

    await controller.act({
      user: { role: "student", userId: 42 },
      body: { otherUserId: "43", action: "request" }
    }, res);

    assert.equal(res.statusCode, expected);

    assert.equal(
      JSON.stringify(res.body).includes(
        "Private database detail"
      ),
      false
    );
  }
});

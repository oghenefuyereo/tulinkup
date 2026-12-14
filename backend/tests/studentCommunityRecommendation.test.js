"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentCommunityRecommendationService
} = require(
  "../src/services/studentCommunityRecommendationService"
);

const {
  createStudentCommunityRecommendationController
} = require(
  "../src/controllers/studentCommunityRecommendationController"
);

function student(overrides = {}) {
  return {
    userId: "2",
    displayName: "Test Learner",
    privateAccount: true,
    sameCampus: false,
    sameProgram: false,
    hasAlumniAffiliation: false,
    recommendationReason: "other_learner",
    affiliations: [],
    outgoingStatus: "none",
    incomingStatus: "none",
    canFollow: true,
    canAccept: false,
    ...overrides
  };
}

function service(students) {
  return createStudentCommunityRecommendationService({
    database: {
      async query(sql, params) {
        assert.match(
          sql,
          /community_recommend_students/
        );

        assert.match(sql, /\$1::bigint/);
        assert.deepEqual(params, ["1"]);

        return {
          rows: [{
            recommendations: { students }
          }]
        };
      }
    }
  });
}

function response() {
  return {
    headers: {},
    statusCode: 200,
    body: null,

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

test("returns eligible recommendations", async () => {
  const result = await service([
    student()
  ]).recommend("1");

  assert.equal(result.students.length, 1);
  assert.equal(result.students[0].userId, "2");
  assert.equal(result.students[0].privateAccount, true);
});

test("supports empty recommendations", async () => {
  assert.deepEqual(
    await service([]).recommend("1"),
    { students: [] }
  );
});

test("strips sensitive response fields", async () => {
  const result = await service([
    student({
      email: "private@example.test",
      phone: "private",
      password_hash: "private",
      profile_image_path: "private"
    })
  ]).recommend("1");

  for (const key of [
    "email",
    "phone",
    "password_hash",
    "profile_image_path"
  ]) {
    assert.equal(
      Object.hasOwn(result.students[0], key),
      false
    );
  }
});

test("rejects self recommendation", async () => {
  await assert.rejects(
    service([
      student({ userId: "1" })
    ]).recommend("1")
  );
});

test("rejects duplicate recommendations", async () => {
  await assert.rejects(
    service([
      student(),
      student()
    ]).recommend("1")
  );
});

test("rejects more than three recommendations", async () => {
  await assert.rejects(
    service([
      student({ userId: "2" }),
      student({ userId: "3" }),
      student({ userId: "4" }),
      student({ userId: "5" })
    ]).recommend("1")
  );
});

test("rejects invalid recommendation reason", async () => {
  await assert.rejects(
    service([
      student({ recommendationReason: "invalid" })
    ]).recommend("1")
  );
});

test("rejects existing outgoing relationships", async () => {
  await assert.rejects(
    service([
      student({
        outgoingStatus: "accepted",
        canFollow: false
      })
    ]).recommend("1")
  );
});

test("rejects pending outgoing requests", async () => {
  await assert.rejects(
    service([
      student({
        outgoingStatus: "pending",
        canFollow: false
      })
    ]).recommend("1")
  );
});

test("rejects students who cannot be followed", async () => {
  await assert.rejects(
    service([
      student({ canFollow: false })
    ]).recommend("1")
  );
});

test("rejects invalid actor identity", async () => {
  await assert.rejects(
    service([]).recommend("invalid")
  );
});

test("controller returns private student recommendations", async () => {
  const controller =
    createStudentCommunityRecommendationController({
      recommendations: service([student()]),
      enabled: () => true
    });

  const res = response();

  await controller.get({
    user: { userId: "1", role: "student" },
    query: {}
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.enabled, true);
  assert.equal(res.body.students.length, 1);
  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );
});

test("controller rejects tutors and guests", async () => {
  const controller =
    createStudentCommunityRecommendationController({
      recommendations: service([]),
      enabled: () => true
    });

  for (const user of [
    undefined,
    { userId: "1", role: "tutor" }
  ]) {
    const res = response();

    await controller.get({ user, query: {} }, res);

    assert.equal(res.statusCode, 403);
  }
});

test("controller respects Community feature flag", async () => {
  const controller =
    createStudentCommunityRecommendationController({
      recommendations: {
        recommend() {
          assert.fail("Disabled feature queried database");
        }
      },
      enabled: () => false
    });

  const res = response();

  await controller.get({
    user: { userId: "1", role: "student" },
    query: {}
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.enabled, false);
});

test("controller rejects client-supplied identity", async () => {
  const controller =
    createStudentCommunityRecommendationController({
      recommendations: {
        recommend() {
          assert.fail("Invalid request queried database");
        }
      },
      enabled: () => true
    });

  const res = response();

  await controller.get({
    user: { userId: "1", role: "student" },
    query: { userId: "2" }
  }, res);

  assert.equal(res.statusCode, 400);
});

test("controller handles database errors safely", async () => {
  for (const [code, expected] of [
    ["P0429", 429],
    ["42501", 403],
    ["22023", 400],
    ["UNKNOWN", 503]
  ]) {
    const controller =
      createStudentCommunityRecommendationController({
        recommendations: {
          async recommend() {
            throw Object.assign(
              new Error("Internal database details"),
              { code }
            );
          }
        },
        enabled: () => true
      });

    const res = response();

    await controller.get({
      user: { userId: "1", role: "student" },
      query: {}
    }, res);

    assert.equal(res.statusCode, expected);
    assert.equal(res.body.success, false);

    assert.equal(
      JSON.stringify(res.body).includes(
        "Internal database details"
      ),
      false
    );

    if (expected === 429) {
      assert.equal(res.headers["Retry-After"], "60");
    }
  }
});

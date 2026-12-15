"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentCommunityProfileService
} = require("../src/services/studentCommunityProfileService");

const {
  createStudentCommunityProfileController
} = require("../src/controllers/studentCommunityProfileController");

const profile = {
  userId: "43",
  displayName: "Test Learner",
  role: "student",
  privateAccount: true,
  canViewDetails: true,
  hasAcceptedRelationship: true,
  affiliations: [],
  details: {
    biography: "About this learner",
    learningInterests: "Programming"
  },
  counts: {
    followers: 1,
    following: 0
  },
  incomingStatus: "none",
  outgoingStatus: "accepted",
  canFollow: false,
  canAccept: false
};

function serviceWith(result) {
  return createStudentCommunityProfileService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_get_student_profile/);
        assert.deepEqual(params, ["42", "43"]);

        return {
          rows: [{ result }]
        };
      }
    }
  });
}

function response() {
  return {
    statusCode: 200,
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

test("approved followers receive permitted profile details", async () => {
  const service = serviceWith({
    available: true,
    profile
  });

  const result = await service.get("42", "43");

  assert.equal(result.details.biography, "About this learner");
  assert.equal(result.counts.followers, 1);
});

test("private profiles return no unauthorized details", async () => {
  const service = serviceWith({
    available: true,
    profile: {
      ...profile,
      canViewDetails: false,
      hasAcceptedRelationship: false,
      outgoingStatus: "none",
      canFollow: true,
      details: null,
      counts: null
    }
  });

  const result = await service.get("42", "43");

  assert.equal(result.details, null);
  assert.equal(result.counts, null);
});

test("unavailable profiles return no student information", async () => {
  const service = serviceWith({
    available: false
  });

  assert.equal(await service.get("42", "43"), null);
});

test("rejects unauthorized private details", async () => {
  const service = serviceWith({
    available: true,
    profile: {
      ...profile,
      canViewDetails: false
    }
  });

  await assert.rejects(() => service.get("42", "43"));
});

test("rejects reverse-only private access", async () => {
  const service = serviceWith({
    available: true,
    profile: {
      ...profile,
      incomingStatus: "accepted",
      outgoingStatus: "none"
    }
  });

  await assert.rejects(() => service.get("42", "43"));
});

test("excludes unexpected sensitive database fields", async () => {
  const service = serviceWith({
    available: true,
    profile: {
      ...profile,
      phone: "private",
      email: "private@example.com",
      profileImagePath: "private/path",
      details: {
        ...profile.details,
        education: "private"
      }
    }
  });

  const result = await service.get("42", "43");

  assert.equal("phone" in result, false);
  assert.equal("email" in result, false);
  assert.equal("profileImagePath" in result, false);
  assert.equal("education" in result.details, false);
});

test("rejects invalid profile identifiers", async () => {
  const service = serviceWith({});

  await assert.rejects(
    () => service.get("42", "42"),
    TypeError
  );

  await assert.rejects(
    () => service.get("42", "0"),
    TypeError
  );
});

test("rejects invalid follower counts", async () => {
  const service = serviceWith({
    available: true,
    profile: {
      ...profile,
      counts: {
        followers: -1,
        following: 0
      }
    }
  });

  await assert.rejects(() => service.get("42", "43"));
});

test("administrator accounts cannot access Community profiles", async () => {
  const controller =
    createStudentCommunityProfileController({
      enabled: () => true,
      profiles: {}
    });

  const res = response();

  await controller.get({
    user: { role: "admin", userId: 42 },
    params: { userId: "43" }
  }, res);

  assert.equal(res.statusCode, 403);
});

test("disabled Community prevents profile retrieval", async () => {
  const controller =
    createStudentCommunityProfileController({
      enabled: () => false,
      profiles: {}
    });

  const res = response();

  await controller.get({
    user: { role: "student", userId: 42 },
    params: { userId: "43" }
  }, res);

  assert.equal(res.statusCode, 503);
});

test("controller uses authenticated identity and prevents caching", async () => {
  const controller =
    createStudentCommunityProfileController({
      enabled: () => true,
      profiles: {
        async get(actor, target) {
          assert.equal(actor, 42);
          assert.equal(target, "43");
          return profile;
        }
      }
    });

  const res = response();

  await controller.get({
    user: { role: "student", userId: 42 },
    params: { userId: "43" }
  }, res);

  assert.equal(res.statusCode, 200);

  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );
});

test("hidden and blocked profiles return generic HTTP 404", async () => {
  const controller =
    createStudentCommunityProfileController({
      enabled: () => true,
      profiles: {
        async get() {
          return null;
        }
      }
    });

  const res = response();

  await controller.get({
    user: { role: "student", userId: 42 },
    params: { userId: "43" }
  }, res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.body.message, "Community profile unavailable.");
});

test("profile API maps rate limits and private errors safely", async () => {
  for (const [code, expected] of [
    ["P0429", 429],
    ["42501", 403],
    ["22023", 400],
    ["XX000", 503]
  ]) {
    const controller =
      createStudentCommunityProfileController({
        enabled: () => true,
        profiles: {
          async get() {
            const error = new Error("Private database detail");
            error.code = code;
            throw error;
          }
        }
      });

    const res = response();

    await controller.get({
      user: { role: "student", userId: 42 },
      params: { userId: "43" }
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

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentCommunityFollowController
} = require("../src/controllers/studentCommunityFollowController");

const {
  createStudentCommunityPreferenceController
} = require("../src/controllers/studentCommunityPreferenceController");

const {
  createStudentCommunityProfileController
} = require("../src/controllers/studentCommunityProfileController");

const {
  createStudentCommunityFollowService
} = require("../src/services/studentCommunityFollowService");

const {
  createStudentCommunityProfileService
} = require("../src/services/studentCommunityProfileService");

const tutor = {
  userId: 42,
  role: "tutor",
  verificationRequired: false
};

const preferences = {
  discoverable: true,
  privateAccount: true,
  shareAffiliations: false
};

const member = {
  userId: "43",
  displayName: "Test Tutor",
  role: "tutor",
  privateAccount: true,
  incomingStatus: "pending",
  outgoingStatus: "none",
  canFollow: true,
  canAccept: true
};

const profile = {
  ...member,
  incomingStatus: "none",
  outgoingStatus: "accepted",
  canFollow: false,
  canAccept: false,
  canViewDetails: true,
  hasAcceptedRelationship: true,
  affiliations: [],
  details: {
    biography: "Experienced tutor",
    learningInterests: ""
  },
  counts: {
    followers: 1,
    following: 0
  }
};

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: null,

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

function followResult(person = member) {
  return {
    students: [person],
    counts: {
      requests: 1,
      sent: 0,
      followers: 0,
      following: 0
    },
    page: 1,
    hasMore: false
  };
}

// 1. Tutor follow-list access.

test("verified tutor can retrieve follow lists", async () => {
  const controller = createStudentCommunityFollowController({
    enabled: () => true,
    follows: {
      async list(id, query) {
        assert.equal(id, 42);
        assert.equal(query.kind, "requests");
        return followResult();
      }
    }
  });

  const res = response();

  await controller.list({
    user: tutor,
    query: { kind: "requests" }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.students[0].role, "tutor");
  assert.equal(res.headers["Cache-Control"], "private, no-store");
});

// 2–7. All six tutor relationship actions.

for (const [action, status] of [
  ["request", "pending"],
  ["accept", "accepted"],
  ["decline", "declined"],
  ["cancel", "cancelled"],
  ["unfollow", "unfollowed"],
  ["remove_follower", "unfollowed"]
]) {
  test(`verified tutor can perform ${action}`, async () => {
    const incoming = [
      "accept", "decline", "remove_follower"
    ].includes(action);

    const controller = createStudentCommunityFollowController({
      enabled: () => true,
      follows: {
        async act(id, input) {
          assert.equal(id, 42);
          assert.deepEqual(input, {
            otherUserId: "43",
            action
          });

          return {
            followerId: incoming ? "43" : "42",
            followedId: incoming ? "42" : "43",
            status
          };
        }
      }
    });

    const res = response();

    await controller.act({
      user: tutor,
      body: { otherUserId: "43", action }
    }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.relationship.status, status);
  });
}

// 8. Tutor privacy retrieval.

test("verified tutor can retrieve privacy preferences", async () => {
  const controller = createStudentCommunityPreferenceController({
    enabled: () => true,
    preferences: {
      async get(id) {
        assert.equal(id, 42);
        return preferences;
      }
    }
  });

  const res = response();

  await controller.get({ user: tutor }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.preferences, preferences);
});

// 9. Tutor privacy updates.

test("verified tutor can update privacy preferences", async () => {
  const controller = createStudentCommunityPreferenceController({
    enabled: () => true,
    preferences: {
      async update(id, input) {
        assert.equal(id, 42);
        assert.deepEqual(input, preferences);
        return input;
      }
    }
  });

  const res = response();

  await controller.update({
    user: tutor,
    body: preferences
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.preferences, preferences);
});

// 10. Tutor community profile access.

test("verified tutor can retrieve authorized community profiles", async () => {
  const controller = createStudentCommunityProfileController({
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
    user: tutor,
    params: { userId: "43" }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.profile.role, "tutor");
  assert.equal(res.headers["Cache-Control"], "private, no-store");
});

// 11–15. Unverified account restrictions.

const forbiddenService = new Proxy({}, {
  get() {
    assert.fail("Unauthorized service access.");
  }
});

const followController = createStudentCommunityFollowController({
  enabled: () => true,
  follows: forbiddenService
});

const preferenceController = createStudentCommunityPreferenceController({
  enabled: () => true,
  preferences: forbiddenService
});

const profileController = createStudentCommunityProfileController({
  enabled: () => true,
  profiles: forbiddenService
});

for (const [name, handler] of [
  ["follow lists", followController.list],
  ["follow actions", followController.act],
  ["privacy retrieval", preferenceController.get],
  ["privacy updates", preferenceController.update],
  ["profile retrieval", profileController.get]
]) {
  test(`unverified accounts cannot access ${name}`, async () => {
    for (const role of ["student", "tutor"]) {
      const res = response();

      await handler({
        user: {
          ...tutor,
          role,
          verificationRequired: true
        },
        query: {},
        body: preferences,
        params: { userId: "43" }
      }, res);

      assert.equal(res.statusCode, 403);
      assert.equal(res.body.success, false);
    }
  });
}

// 16. Tutor role preserved in follow service.

test("follow service preserves tutor role and excludes email", async () => {
  const service = createStudentCommunityFollowService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_list_follows/);
        assert.deepEqual(params, ["42", "requests", 1]);

        return {
          rows: [{
            result: followResult({
              ...member,
              email: "private@example.invalid"
            })
          }]
        };
      }
    }
  });

  const result = await service.list("42");

  assert.equal(result.students[0].role, "tutor");
  assert.equal("email" in result.students[0], false);
});

// 17. Invalid roles rejected in follow lists.

test("follow service rejects invalid member roles", async () => {
  for (const role of ["admin", "unknown", null, undefined]) {
    const service = createStudentCommunityFollowService({
      database: {
        async query() {
          return {
            rows: [{
              result: followResult({ ...member, role })
            }]
          };
        }
      }
    });

    await assert.rejects(
      () => service.list("42"),
      /Invalid follow list student/
    );
  }
});

// 18. Tutor profile response mapping.

test("profile service preserves authorized tutor details", async () => {
  const service = createStudentCommunityProfileService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_get_student_profile/);
        assert.deepEqual(params, ["42", "43"]);

        return {
          rows: [{
            result: {
              available: true,
              profile: {
                ...profile,
                email: "private@example.invalid"
              }
            }
          }]
        };
      }
    }
  });

  const result = await service.get("42", "43");

  assert.equal(result.role, "tutor");
  assert.equal(result.details.biography, "Experienced tutor");
  assert.equal("email" in result, false);
});

// 19. Invalid profile roles rejected.

test("profile service rejects invalid account roles", async () => {
  for (const role of ["admin", "unknown", null, undefined]) {
    const service = createStudentCommunityProfileService({
      database: {
        async query() {
          return {
            rows: [{
              result: {
                available: true,
                profile: { ...profile, role }
              }
            }]
          };
        }
      }
    });

    await assert.rejects(
      () => service.get("42", "43"),
      /Invalid Community profile/
    );
  }
});

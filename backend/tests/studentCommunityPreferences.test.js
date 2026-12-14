"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validPreferences,
  createStudentCommunityPreferenceService
} = require("../src/services/studentCommunityPreferenceService");

const {
  createStudentCommunityPreferenceController
} = require("../src/controllers/studentCommunityPreferenceController");

const defaults = {
  discoverable: false,
  privateAccount: true,
  shareAffiliations: false
};

function createResponse() {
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

test("accepts valid boolean preferences", () => {
  assert.equal(validPreferences(defaults), true);
});

test("rejects extra preference properties", () => {
  assert.equal(
    validPreferences({ ...defaults, userId: 99 }),
    false
  );
});

test("rejects non-boolean and missing values", () => {
  assert.equal(
    validPreferences({
      ...defaults,
      discoverable: "true"
    }),
    false
  );

  assert.equal(
    validPreferences({ discoverable: true }),
    false
  );
});

test("retrieves only authenticated student preferences", async () => {
  const service = createStudentCommunityPreferenceService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_get_student_preferences/);
        assert.deepEqual(params, ["42"]);
        return { rows: [{ preferences: defaults }] };
      }
    }
  });

  assert.deepEqual(await service.get(42), defaults);
});

test("updates preferences using parameterized SQL", async () => {
  const service = createStudentCommunityPreferenceService({
    database: {
      async query(sql, params) {
        assert.match(sql, /community_set_student_preferences/);
        assert.deepEqual(params, ["42", true, false, true]);

        return {
          rows: [{
            preferences: {
              discoverable: true,
              privateAccount: false,
              shareAffiliations: true
            }
          }]
        };
      }
    }
  });

  const result = await service.update(42, {
    discoverable: true,
    privateAccount: false,
    shareAffiliations: true
  });

  assert.equal(result.discoverable, true);
});

test("rejects invalid student identifiers", async () => {
  const service = createStudentCommunityPreferenceService({
    database: {
      async query() {
        assert.fail("Database should not be queried.");
      }
    }
  });

  for (const value of [
    null,
    0,
    -1,
    "1; SELECT 1",
    "9223372036854775808",
    Number.MAX_SAFE_INTEGER + 1
  ]) {
    await assert.rejects(() => service.get(value), TypeError);
  }
});

test("rejects invalid database responses", async () => {
  const service = createStudentCommunityPreferenceService({
    database: {
      async query() {
        return { rows: [{ preferences: {} }] };
      }
    }
  });

  await assert.rejects(() => service.get(42));
});

test("blocks tutor and administrator accounts", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => true,
      preferences: {
        async get() {
          assert.fail("Unexpected database access.");
        }
      }
    });

  for (const role of ["tutor", "admin"]) {
    const res = createResponse();

    await controller.get({
      user: { userId: 42, role }
    }, res);

    assert.equal(res.statusCode, 403);
  }
});

test("disabled Community returns no preferences", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => false,
      preferences: {}
    });

  const res = createResponse();

  await controller.get({
    user: { userId: 42, role: "student" }
  }, res);

  assert.deepEqual(res.body, {
    success: true,
    enabled: false
  });

  assert.equal(
    res.headers["Cache-Control"],
    "private, no-store"
  );
});

test("disabled Community blocks updates", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => false,
      preferences: {}
    });

  const res = createResponse();

  await controller.update({
    user: { userId: 42, role: "student" },
    body: defaults
  }, res);

  assert.equal(res.statusCode, 503);
});

test("rejects attempts to update another student's settings", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => true,
      preferences: {
        async update() {
          assert.fail("Unauthorized update.");
        }
      }
    });

  const res = createResponse();

  await controller.update({
    user: { userId: 42, role: "student" },
    body: { ...defaults, userId: 99 }
  }, res);

  assert.equal(res.statusCode, 400);
});

test("uses authenticated identity for successful updates", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => true,
      preferences: {
        async update(id, preferences) {
          assert.equal(id, 42);
          return preferences;
        }
      }
    });

  const res = createResponse();

  await controller.update({
    user: { userId: 42, role: "student" },
    body: defaults
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.preferences, defaults);
});

test("maps database authorization errors to HTTP 403", async () => {
  const controller =
    createStudentCommunityPreferenceController({
      enabled: () => true,
      preferences: {
        async get() {
          const error = new Error("Private database error");
          error.code = "42501";
          throw error;
        }
      }
    });

  const res = createResponse();

  await controller.get({
    user: { userId: 42, role: "student" }
  }, res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body.message, "Community access denied.");
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentPresencePreferenceService
} = require("../src/services/studentPresencePreferenceService");

const {
  createStudentPresencePreferenceController
} = require("../src/controllers/studentPresencePreferenceController");

test("student presence is hidden by default", async () => {
  const preferences = createStudentPresencePreferenceService({
    database: {
      async query(sql, params) {
        assert.deepEqual(params, ["9"]);
        assert.match(sql, /COALESCE\(p\.share_presence, FALSE\)/);

        return {
          rows: [{ share_presence: false }]
        };
      }
    }
  });

  assert.deepEqual(
    await preferences.get("9"),
    { sharePresence: false }
  );
});

test("student can save a boolean sharing preference", async () => {
  const preferences = createStudentPresencePreferenceService({
    database: {
      async query(sql, params) {
        assert.deepEqual(params, ["9", true]);
        assert.match(sql, /ON CONFLICT \(user_id\)/);

        return {
          rows: [{ share_presence: true }]
        };
      }
    }
  });

  assert.deepEqual(
    await preferences.update("9", true),
    { sharePresence: true }
  );
});

function response() {
  return {
    code: 200,
    body: null,
    headers: {},

    set(key, value) {
      this.headers[key] = value;
      return this;
    },

    status(code) {
      this.code = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("non-students cannot change sharing preferences", async () => {
  const controller = createStudentPresencePreferenceController({
    enabled: () => true,
    preferences: {
      update() {
        assert.fail("Unauthorized update");
      }
    }
  });

  const res = response();

  await controller.update({
    user: { userId: "12", role: "tutor" },
    body: { sharePresence: true }
  }, res);

  assert.equal(res.code, 403);
});

test("a student cannot choose another user's ID", async () => {
  const controller = createStudentPresencePreferenceController({
    enabled: () => true,
    preferences: {
      update() {
        assert.fail("Spoofed update");
      }
    }
  });

  const res = response();

  await controller.update({
    user: { userId: "9", role: "student" },
    body: {
      userId: "10",
      sharePresence: true
    }
  }, res);

  assert.equal(res.code, 400);
});

test("updates use the authenticated identity", async () => {
  const controller = createStudentPresencePreferenceController({
    enabled: () => true,

    preferences: {
      async update(id, sharing) {
        assert.equal(id, "9");
        assert.equal(sharing, false);

        return { sharePresence: false };
      }
    }
  });

  const res = response();

  await controller.update({
    user: { userId: "9", role: "student" },
    body: { sharePresence: false }
  }, res);

  assert.equal(res.code, 200);
  assert.equal(res.body.sharePresence, false);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
});

test("disabled student presence fails closed", async () => {
  const controller = createStudentPresencePreferenceController({
    enabled: () => false,

    preferences: {
      get() {
        assert.fail("Disabled preference query");
      }
    }
  });

  const res = response();

  await controller.get({
    user: { userId: "9", role: "student" }
  }, res);

  assert.equal(res.code, 503);
});

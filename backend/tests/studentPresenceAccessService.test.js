"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentPresenceAccessService
} = require("../src/services/studentPresenceAccessService");

function viewer(overrides = {}) {
  return {
    userId: "12",
    role: "tutor",
    sessionVersion: 0,
    sessionDigest: "a".repeat(64),
    sessionExpires: Math.floor(Date.now() / 1000) + 300,
    ...overrides
  };
}

test("authorized conversation returns only the student ID", async () => {
  const service = createStudentPresenceAccessService({
    database: {
      async query(sql, params) {
        assert.deepEqual(params, ["5", "12", 0, "a".repeat(64)]);
        assert.match(sql, /p\.share_presence = TRUE/);
        assert.match(sql, /user_blocks/);
        assert.match(sql, /revoked_auth_sessions/);
        assert.match(sql, /conversation_participants/);
        assert.match(sql, /m\.sender_id = s\.id/);

        return {
          rows: [{ student_id: "9" }]
        };
      }
    }
  });

  assert.equal(
    await service.getAuthorizedStudent(viewer(), "5"),
    "9"
  );
});

test("unauthorized or hidden student returns no identity", async () => {
  const service = createStudentPresenceAccessService({
    database: {
      async query() {
        return { rows: [] };
      }
    }
  });

  assert.equal(
    await service.getAuthorizedStudent(viewer(), "5"),
    null
  );
});

test("anonymous, student and administrator viewers are rejected", async () => {
  const service = createStudentPresenceAccessService({
    database: {
      async query() {
        assert.fail("Database must not be queried.");
      }
    }
  });

  for (const identity of [
    null,
    viewer({ role: "student" }),
    viewer({ role: "admin" })
  ]) {
    assert.equal(
      await service.getAuthorizedStudent(identity, "5"),
      null
    );
  }
});

test("invalid conversation IDs and expired sessions are rejected", async () => {
  const service = createStudentPresenceAccessService({
    database: {
      async query() {
        assert.fail("Database must not be queried.");
      }
    }
  });

  for (const id of [
    "", "0", "01", "abc", "1 OR 1=1",
    "9223372036854775808"
  ]) {
    assert.equal(
      await service.getAuthorizedStudent(viewer(), id),
      null
    );
  }

  assert.equal(
    await service.getAuthorizedStudent(
      viewer({ sessionExpires: 1 }),
      "5"
    ),
    null
  );
});

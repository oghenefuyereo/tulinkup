"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentCommunityImageService
} = require(
  "../src/services/studentCommunityImageService"
);

function service(profile) {
  return createStudentCommunityImageService({
    profiles: {
      async get(actor, target) {
        assert.equal(actor, "1");
        assert.equal(target, "2");

        return profile;
      }
    }
  });
}

function profile(overrides = {}) {
  return {
    userId: "2",
    privateAccount: false,
    canViewDetails: true,
    outgoingStatus: "none",
    ...overrides
  };
}

test("allows authorized public student image", async () => {
  assert.equal(
    await service(profile()).authorize("1", "2"),
    true
  );
});

test("denies unavailable or blocked profile", async () => {
  assert.equal(
    await service(null).authorize("1", "2"),
    false
  );
});

test("denies restricted profile details", async () => {
  assert.equal(
    await service(profile({
      canViewDetails: false
    })).authorize("1", "2"),
    false
  );
});

test("denies unapproved private profile", async () => {
  assert.equal(
    await service(profile({
      privateAccount: true
    })).authorize("1", "2"),
    false
  );
});

test("denies pending private follow request", async () => {
  assert.equal(
    await service(profile({
      privateAccount: true,
      outgoingStatus: "pending"
    })).authorize("1", "2"),
    false
  );
});

test("allows approved private follower", async () => {
  assert.equal(
    await service(profile({
      privateAccount: true,
      outgoingStatus: "accepted"
    })).authorize("1", "2"),
    true
  );
});

test("rejects mismatched target identity", async () => {
  assert.equal(
    await service(profile({
      userId: "3"
    })).authorize("1", "2"),
    false
  );
});

test("rejects self access through Community endpoint", async () => {
  assert.equal(
    await service(null).authorize("1", "1"),
    false
  );
});

test("rejects malformed identifiers", async () => {
  for (const id of [
    "invalid",
    "0",
    "-1",
    "9223372036854775808"
  ]) {
    await assert.rejects(
      service(null).authorize("1", id)
    );
  }
});

test("fails closed when authorization service fails", async () => {
  const authorization =
    createStudentCommunityImageService({
      profiles: {
        async get() {
          throw new Error("Database unavailable.");
        }
      }
    });

  await assert.rejects(
    authorization.authorize("1", "2")
  );
});

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateReviewDecision,
  reviewVolunteerApplication,
  listVolunteerApplications
} = require("../src/services/adminCampusVolunteerService");

const id = "12345678-1234-4234-8234-123456789abc";

test("pending application may be approved", () => {
  const result = validateReviewDecision(id, {
    expectedStatus: "pending",
    status: "approved",
    reason: "eligible"
  });

  assert.equal(result.status, "approved");
});

test("pending application may be declined", () => {
  assert.equal(
    validateReviewDecision(id, {
      expectedStatus: "pending",
      status: "declined",
      reason: "insufficient_information"
    }).status,
    "declined"
  );
});

test("approved application may be revoked", () => {
  assert.equal(
    validateReviewDecision(id, {
      expectedStatus: "approved",
      status: "revoked",
      reason: "membership_inactive"
    }).status,
    "revoked"
  );
});

test("declined application cannot be directly approved", () => {
  assert.throws(() =>
    validateReviewDecision(id, {
      expectedStatus: "declined",
      status: "approved",
      reason: "eligible"
    })
  );
});

test("invalid review reason is rejected", () => {
  assert.throws(() =>
    validateReviewDecision(id, {
      expectedStatus: "pending",
      status: "approved",
      reason: "policy_violation"
    })
  );
});

test("forged reviewer identity is rejected", () => {
  assert.throws(() =>
    validateReviewDecision(id, {
      expectedStatus: "pending",
      status: "approved",
      reason: "eligible",
      reviewedBy: "1"
    })
  );
});

test("invalid application ID is rejected", () => {
  assert.throws(() =>
    validateReviewDecision("invalid", {
      expectedStatus: "pending",
      status: "approved",
      reason: "eligible"
    })
  );
});

test("student cannot approve volunteer application", async () => {
  await assert.rejects(
    reviewVolunteerApplication(
      { role: "student", userId: "7" },
      id,
      {
        expectedStatus: "pending",
        status: "approved",
        reason: "eligible"
      }
    ),
    error => error.statusCode === 403
  );
});

test("student cannot access administrator application list", async () => {
  await assert.rejects(
    listVolunteerApplications({
      role: "student",
      userId: "7"
    }),
    error => error.statusCode === 403
  );
});

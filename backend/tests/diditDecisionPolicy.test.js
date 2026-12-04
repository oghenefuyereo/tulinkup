"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  TEST_VALIDITY_DAYS,
  resolveAuthoritativeDecision,
} = require("../src/services/diditDecisionPolicy");

const cases = [
  ["pending", "Not Started", "pending"],
  ["pending", "In Progress", "pending"],
  ["pending", "Awaiting User", "pending"],
  ["pending", "In Review", "under_review"],
  ["pending", "Resubmitted", "under_review"],
  ["pending", "Approved", "verified"],
  ["pending", "Declined", "rejected"],
  ["pending", "Abandoned", "requires_resubmission"],
  ["pending", "Expired", "requires_resubmission"],
  ["pending", "Kyc Expired", "requires_resubmission"],

  ["under_review", "Not Started", "under_review"],
  ["under_review", "In Progress", "under_review"],
  ["under_review", "Awaiting User", "under_review"],
  ["under_review", "In Review", "under_review"],
  ["under_review", "Resubmitted", "under_review"],
  ["under_review", "Approved", "verified"],
  ["under_review", "Declined", "rejected"],
  ["under_review", "Abandoned", "requires_resubmission"],
  ["under_review", "Expired", "requires_resubmission"],
  ["under_review", "Kyc Expired", "requires_resubmission"],

  ["verified", "Approved", "verified"],
  ["verified", "Not Started", "revoked"],
  ["verified", "In Progress", "revoked"],
  ["verified", "Awaiting User", "revoked"],
  ["verified", "In Review", "revoked"],
  ["verified", "Resubmitted", "revoked"],
  ["verified", "Declined", "revoked"],
  ["verified", "Abandoned", "revoked"],
  ["verified", "Expired", "revoked"],
  ["verified", "Kyc Expired", "expired"],
];

const auditTypes = {
  under_review: "review_started",
  verified: "verified",
  rejected: "rejected",
  requires_resubmission: "resubmission_requested",
  expired: "expired",
  revoked: "revoked",
};

for (const [current, provider, expected] of cases) {
  test(`${current} + ${provider} -> ${expected}`, () => {
    const result = resolveAuthoritativeDecision(
      current,
      provider
    );

    assert.equal(result.previousStatus, current);
    assert.equal(result.nextStatus, expected);
    assert.equal(result.providerStatus, provider);
    assert.equal(result.changed, current !== expected);

    assert.equal(
      result.grantVerification,
      current !== expected && expected === "verified"
    );

    assert.equal(
      result.removeVerification,
      current === "verified" && expected !== "verified"
    );

    assert.equal(
      result.auditEventType,
      current === expected
        ? null
        : auditTypes[expected]
    );
  });
}

for (const status of [
  "rejected",
  "requires_resubmission",
  "expired",
  "revoked",
]) {
  test(`Does not automatically restore ${status}`, () => {
    const result = resolveAuthoritativeDecision(
      status,
      "Approved"
    );

    assert.equal(result.nextStatus, status);
    assert.equal(result.changed, false);
    assert.equal(result.grantVerification, false);
    assert.equal(result.auditEventType, null);
  });
}

test("Repeated approval does not grant verification again", () => {
  const result = resolveAuthoritativeDecision(
    "verified",
    "Approved"
  );

  assert.equal(result.grantVerification, false);
  assert.equal(result.removeVerification, false);
  assert.equal(result.changed, false);
});

test("Rejects unsupported provider status", () => {
  assert.throws(
    () => resolveAuthoritativeDecision(
      "pending",
      "Unknown"
    ),
    { statusCode: 400 }
  );
});

test("Rejects unsupported internal status", () => {
  assert.throws(
    () => resolveAuthoritativeDecision(
      "unknown",
      "Approved"
    ),
    { statusCode: 400 }
  );
});

test("Returns an immutable decision", () => {
  const result = resolveAuthoritativeDecision(
    "pending",
    "Approved"
  );

  assert.equal(Object.isFrozen(result), true);
});

test("Uses the provisional sandbox validity period", () => {
  assert.equal(TEST_VALIDITY_DAYS, 365);
});

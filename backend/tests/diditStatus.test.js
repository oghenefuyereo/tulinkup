"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  mapDiditStatus,
  resolveDiditStatus,
} = require("../src/services/diditStatusService");

// Verify all supported provider status mappings.
const mappings = [
  ["Not Started", "pending"],
  ["In Progress", "pending"],
  ["Awaiting User", "pending"],
  ["In Review", "under_review"],
  ["Resubmitted", "under_review"],
  ["Approved", "verified"],
  ["Declined", "rejected"],
  ["Abandoned", "requires_resubmission"],
  ["Expired", "requires_resubmission"],
  ["Kyc Expired", "expired"],
];

for (const [provider, expected] of mappings) {
  test(`Maps ${provider} to ${expected}`, () => {
    assert.equal(mapDiditStatus(provider), expected);
  });
}

// Reject invalid or unsupported provider statuses.
for (const invalid of [
  null,
  undefined,
  123,
  "",
  "approved",
  "Unknown",
  "__proto__",
  "constructor",
]) {
  test(`Rejects invalid provider status: ${String(invalid)}`, () => {
    assert.throws(
      () => mapDiditStatus(invalid),
      { statusCode: 400 }
    );
  });
}

// Validate the proposed verification lifecycle.
const transitions = [
  ["pending", "Approved", "verified"],
  ["pending", "Declined", "rejected"],
  ["pending", "In Review", "under_review"],
  ["pending", "Abandoned", "requires_resubmission"],
  ["pending", "Expired", "requires_resubmission"],
  ["pending", "Kyc Expired", "requires_resubmission"],

  ["under_review", "Not Started", "under_review"],
  ["under_review", "In Progress", "under_review"],
  ["under_review", "Awaiting User", "under_review"],
  ["under_review", "Approved", "verified"],
  ["under_review", "Declined", "rejected"],
  ["under_review", "Resubmitted", "under_review"],
  ["under_review", "Kyc Expired", "requires_resubmission"],

  ["verified", "Approved", "verified"],
  ["verified", "In Progress", "verified"],
  ["verified", "Not Started", "verified"],
  ["verified", "Kyc Expired", "expired"],
  ["verified", "Declined", "revoked"],

  ["rejected", "Approved", "rejected"],
  ["requires_resubmission", "Approved", "requires_resubmission"],
  ["expired", "Approved", "expired"],
  ["revoked", "Approved", "revoked"],
];

for (const [current, provider, expected] of transitions) {
  test(`${current} + ${provider} becomes ${expected}`, () => {
    assert.equal(
      resolveDiditStatus(current, provider),
      expected
    );
  });
}

test("Rejects an invalid internal verification status", () => {
  assert.throws(
    () => resolveDiditStatus("unknown", "Approved"),
    { statusCode: 400 }
  );
});

test("Rejects unsupported provider decisions", () => {
  assert.throws(
    () => resolveDiditStatus("pending", "Unknown"),
    { statusCode: 400 }
  );
});

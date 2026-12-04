"use strict";

const {
  verificationError,
} = require("../utils/tutorVerification");

const {
  mapDiditStatus,
  resolveDiditStatus,
} = require("./diditStatusService");

// Sandbox validity period only.
// Production validity policy requires separate approval.
const TEST_VALIDITY_DAYS = 365;

const AUDIT_EVENT_TYPES = Object.freeze({
  under_review: "review_started",
  verified: "verified",
  rejected: "rejected",
  requires_resubmission: "resubmission_requested",
  expired: "expired",
  revoked: "revoked",
});

// Apply this policy only to authoritative API decisions,
// never directly to an incoming webhook status.
function resolveAuthoritativeDecision(
  currentStatus,
  providerStatus
) {
  mapDiditStatus(providerStatus);

  let nextStatus = resolveDiditStatus(
    currentStatus,
    providerStatus
  );

  // An authoritative non-approved decision must not
  // leave an existing verification marked as verified.
  if (
    currentStatus === "verified" &&
    providerStatus !== "Approved"
  ) {
    nextStatus =
      providerStatus === "Kyc Expired"
        ? "expired"
        : "revoked";
  }

  const changed = nextStatus !== currentStatus;

  const auditEventType = changed
    ? AUDIT_EVENT_TYPES[nextStatus]
    : null;

  if (changed && !auditEventType) {
    throw verificationError(
      "Unsupported verification transition.",
      409
    );
  }

  return Object.freeze({
    previousStatus: currentStatus,
    nextStatus,
    providerStatus,
    changed,
    auditEventType,
    grantVerification:
      changed && nextStatus === "verified",
    removeVerification:
      currentStatus === "verified" &&
      nextStatus !== "verified",
  });
}

module.exports = {
  TEST_VALIDITY_DAYS,
  resolveAuthoritativeDecision,
};

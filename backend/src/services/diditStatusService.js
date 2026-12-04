"use strict";

const {
  verificationError,
} = require("../utils/tutorVerification");

// Translate supported Didit statuses into internal statuses.
const STATUS_MAP = Object.freeze({
  "Not Started": "pending",
  "In Progress": "pending",
  "Awaiting User": "pending",
  "In Review": "under_review",
  "Resubmitted": "under_review",
  "Approved": "verified",
  "Declined": "rejected",
  "Abandoned": "requires_resubmission",
  "Expired": "requires_resubmission",
  "Kyc Expired": "expired",
});

// Map a provider status without modifying database records.
function mapDiditStatus(providerStatus) {
  if (
    typeof providerStatus !== "string" ||
    !Object.hasOwn(STATUS_MAP, providerStatus)
  ) {
    throw verificationError(
      "Unsupported verification provider status.",
      400
    );
  }

  return STATUS_MAP[providerStatus];
}

// Prevent stale provider updates from reversing decisions.
function resolveDiditStatus(
  currentStatus,
  providerStatus
) {
  const nextStatus = mapDiditStatus(providerStatus);

  switch (currentStatus) {
    case "pending":
      if (nextStatus === "expired") {
        return "requires_resubmission";
      }

      return nextStatus;

    case "under_review":
      if (nextStatus === "pending") {
        return "under_review";
      }

      if (nextStatus === "expired") {
        return "requires_resubmission";
      }

      return nextStatus;

    case "verified":
      if (providerStatus === "Kyc Expired") {
        return "expired";
      }

      if (providerStatus === "Declined") {
        return "revoked";
      }

      return "verified";

    case "rejected":
    case "requires_resubmission":
    case "expired":
    case "revoked":
      return currentStatus;

    default:
      throw verificationError(
        "Unsupported internal verification status.",
        400
      );
  }
}

module.exports = {
  mapDiditStatus,
  resolveDiditStatus,
};

"use strict";

const {
  verificationError,
  validateVerificationStatus,
} = require("../utils/tutorVerification");

const {
  STRIPE_SESSION_STATUSES,
} = require("./stripeIdentityService");

// Local statuses that automated provider updates must not reopen.
const CLOSED_STATUSES = Object.freeze([
  "rejected",
  "requires_resubmission",
  "expired",
  "revoked",
]);

// Determine a safe local status from a trusted provider result.
// This function does not perform database or Stripe API requests.
function decideStripeIdentityStatus(
  currentStatus,
  providerStatus
) {
  const current =
    validateVerificationStatus(currentStatus);

  if (
    !STRIPE_SESSION_STATUSES.includes(providerStatus)
  ) {
    throw verificationError(
      "Unsupported identity provider status.",
      502
    );
  }

  // Never reopen a closed verification automatically.
  if (CLOSED_STATUSES.includes(current)) {
    return {
      action: "ignore",
      previousStatus: current,
      newStatus: current,
      eventType: null,
      reasonCode: null,
    };
  }

  // Protect verified records from stale provider events.
  if (current === "verified") {
    if (providerStatus !== "verified") {
      return {
        action: "requires_review",
        previousStatus: current,
        newStatus: current,
        eventType: null,
        reasonCode: null,
      };
    }

    return {
      action: "no_change",
      previousStatus: current,
      newStatus: current,
      eventType: null,
      reasonCode: null,
    };
  }

  let nextStatus = current;
  let eventType = null;
  let reasonCode = null;

  switch (providerStatus) {
    case "requires_input":
      // Keep the existing local status while allowing
      // the tutor to retry the same provider session.
      break;

    case "processing":
      if (current === "pending") {
        nextStatus = "under_review";
        eventType = "review_started";
      }
      break;

    case "verified":
      nextStatus = "verified";
      eventType = "verified";
      reasonCode = "documents_accepted";
      break;

    case "canceled":
      nextStatus = "requires_resubmission";
      eventType = "resubmission_requested";
      break;

    default:
      throw verificationError(
        "Unsupported identity provider status.",
        502
      );
  }

  return {
    action:
      nextStatus === current
        ? "no_change"
        : "update",
    previousStatus: current,
    newStatus: nextStatus,
    eventType,
    reasonCode,
  };
}

module.exports = {
  CLOSED_STATUSES,
  decideStripeIdentityStatus,
};

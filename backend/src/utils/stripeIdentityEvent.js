"use strict";

const {
  verificationError,
  validateVerificationId,
} = require("./tutorVerification");

const {
  validateStripeSessionId,
  buildVerificationReference,
} = require("../services/stripeIdentityService");

// Supported Stripe Identity lifecycle events.
const SUPPORTED_IDENTITY_EVENTS = Object.freeze({
  "identity.verification_session.created":
    null,
  "identity.verification_session.requires_input":
    "requires_input",
  "identity.verification_session.processing":
    "processing",
  "identity.verification_session.verified":
    "verified",
  "identity.verification_session.canceled":
    "canceled",
});

// Extract the local verification ID from a Stripe reference.
function parseVerificationReference(reference) {
  if (typeof reference !== "string") {
    throw verificationError(
      "Invalid verification reference."
    );
  }

  const match = reference.match(
    /^tulinkup_test_identity_([1-9][0-9]{0,18})$/
  );

  if (!match) {
    throw verificationError(
      "Invalid verification reference."
    );
  }

  const id = validateVerificationId(match[1]);

  if (buildVerificationReference(id) !== reference) {
    throw verificationError(
      "Invalid verification reference."
    );
  }

  return id;
}

// Validate the structure of an authenticated Stripe event.
// Signature verification must happen before calling this utility.
function normalizeStripeIdentityEvent(event) {
  if (
    !event ||
    event.object !== "event" ||
    event.livemode !== false ||
    event.account ||
    event.context ||
    typeof event.id !== "string" ||
    event.id.length > 255 ||
    !/^evt_[A-Za-z0-9]+$/.test(event.id) ||
    typeof event.type !== "string"
  ) {
    throw verificationError(
      "Invalid identity provider event."
    );
  }

  // Ignore event types that are not part of this integration.
  if (
    !Object.hasOwn(
      SUPPORTED_IDENTITY_EVENTS,
      event.type
    )
  ) {
    return null;
  }

  if (
    !Number.isSafeInteger(event.created) ||
    event.created <= 0 ||
    event.created > Math.floor(Date.now() / 1000) + 300
  ) {
    throw verificationError(
      "Invalid identity event timestamp."
    );
  }

  const session = event.data?.object;

  if (
    !session ||
    session.object !== "identity.verification_session" ||
    session.livemode !== false
  ) {
    throw verificationError(
      "Invalid identity verification session."
    );
  }

  const expectedStatus =
    SUPPORTED_IDENTITY_EVENTS[event.type];

  if (
    expectedStatus !== null &&
    session.status !== expectedStatus
  ) {
    throw verificationError(
      "Conflicting identity event status."
    );
  }

  const verificationId =
    parseVerificationReference(
      session.client_reference_id
    );

  const providerSessionId =
    validateStripeSessionId(session.id);

  // Return only the fields required for reconciliation.
  return {
    verificationId,
    provider: "stripe_identity",
    environment: "test",
    providerEventId: event.id,
    eventType: event.type,
    providerSessionId,
    providerCreatedAt: new Date(
      event.created * 1000
    ).toISOString(),
  };
}

module.exports = {
  SUPPORTED_IDENTITY_EVENTS,
  parseVerificationReference,
  normalizeStripeIdentityEvent,
};

"use strict";

const {
  getStripeIdentityConfiguration,
  getStripeIdentityClient,
} = require("../config/stripeIdentity");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

// Supported Stripe Identity session statuses.
const STRIPE_SESSION_STATUSES = Object.freeze([
  "requires_input",
  "processing",
  "verified",
  "canceled",
]);

// Validate an external Stripe verification session ID.
function validateStripeSessionId(value) {
  if (
    typeof value !== "string" ||
    value.length > 255 ||
    !/^vs_[A-Za-z0-9]+$/.test(value)
  ) {
    throw verificationError(
      "Invalid identity verification session.",
      400
    );
  }

  return value;
}

// Generate a stable reference for the local verification record.
function buildVerificationReference(verificationId) {
  const id = validateVerificationId(verificationId);

  return `tulinkup_test_identity_${id}`;
}

// Generate a stable idempotency key for session creation.
function buildVerificationIdempotencyKey(verificationId) {
  const reference =
    buildVerificationReference(verificationId);

  return `${reference}_create_v1`;
}

// Accept only valid Stripe-hosted verification URLs.
function validateHostedVerificationUrl(value) {
  if (typeof value !== "string") {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "verify.stripe.com" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    return url.href;
  } catch {
    return null;
  }
}

// Return only the provider fields required by TuLinkUp.
function normalizeStripeVerificationSession(
  session,
  verificationId
) {
  const reference =
    buildVerificationReference(verificationId);

  if (
    !session ||
    session.object !== "identity.verification_session" ||
    session.livemode !== false ||
    session.client_reference_id !== reference ||
    !STRIPE_SESSION_STATUSES.includes(session.status)
  ) {
    throw verificationError(
      "Unexpected identity verification response.",
      502
    );
  }

  let sessionId;

  try {
    sessionId = validateStripeSessionId(session.id);
  } catch {
    throw verificationError(
      "Unexpected identity verification response.",
      502
    );
  }

  return {
    sessionId,
    provider: "stripe_identity",
    environment: "test",
    providerStatus: session.status,
    hostedUrl:
      session.status === "requires_input"
        ? validateHostedVerificationUrl(session.url)
        : null,
  };
}

// Create a verification session using the configured flow.
// The caller must supply an authorized local verification ID.
async function createStripeVerificationSession(
  verificationId
) {
  const id = validateVerificationId(verificationId);

  const { stripe, flowId } =
    getStripeIdentityConfiguration();

  const reference =
    buildVerificationReference(id);

  let session;

  try {
    session =
      await stripe.identity.verificationSessions.create(
        {
          verification_flow: flowId,
          client_reference_id: reference,
        },
        {
          idempotencyKey:
            buildVerificationIdempotencyKey(id),
        }
      );
  } catch {
    // Never expose raw Stripe errors or sensitive responses.
    throw verificationError(
      "Identity verification could not be started. Please try again later.",
      503
    );
  }

  return normalizeStripeVerificationSession(
    session,
    id
  );
}

// Retrieve an existing verification session.
// The caller must confirm ownership before invoking this method.
async function retrieveStripeVerificationSession(
  verificationId,
  providerSessionId
) {
  const id = validateVerificationId(verificationId);

  const sessionId =
    validateStripeSessionId(providerSessionId);

  const stripe = getStripeIdentityClient();

  let session;

  try {
    session =
      await stripe.identity.verificationSessions.retrieve(
        sessionId
      );
  } catch {
    throw verificationError(
      "Identity verification status is temporarily unavailable.",
      503
    );
  }

  const result =
    normalizeStripeVerificationSession(session, id);

  if (result.sessionId !== sessionId) {
    throw verificationError(
      "Unexpected identity verification response.",
      502
    );
  }

  return result;
}

module.exports = {
  STRIPE_SESSION_STATUSES,
  validateStripeSessionId,
  buildVerificationReference,
  buildVerificationIdempotencyKey,
  validateHostedVerificationUrl,
  normalizeStripeVerificationSession,
  createStripeVerificationSession,
  retrieveStripeVerificationSession,
};

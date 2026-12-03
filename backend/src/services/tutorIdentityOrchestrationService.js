"use strict";

const {
  getStripeIdentityConfiguration,
  IDENTITY_PROVIDER,
  IDENTITY_ENVIRONMENT,
} = require("../config/stripeIdentity");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

const {
  reserveStripeIdentityVerification,
  associateStripeIdentitySession,
} = require("./tutorVerificationService");

const {
  createStripeVerificationSession,
  retrieveStripeVerificationSession,
  validateHostedVerificationUrl,
} = require("./stripeIdentityService");

// Create or resume an authenticated tutor's identity verification.
async function startTutorIdentityVerification(tutorUserId) {
  const tutorId = validateVerificationId(tutorUserId);

  // Validate configuration before reserving a database record.
  getStripeIdentityConfiguration();

  // Reserve or retrieve the tutor's current verification.
  const reservation =
    await reserveStripeIdentityVerification(tutorId);

  const verificationId =
    validateVerificationId(reservation.id);

  if (
    String(reservation.tutor_user_id) !== tutorId ||
    reservation.provider !== IDENTITY_PROVIDER ||
    reservation.environment !== IDENTITY_ENVIRONMENT
  ) {
    throw verificationError(
      "Unexpected verification reservation.",
      503
    );
  }

  let session;

  // Resume the existing session rather than creating another.
  if (reservation.provider_session_id) {
    session = await retrieveStripeVerificationSession(
      verificationId,
      reservation.provider_session_id
    );
  } else {
    // The Stripe API service uses a stable idempotency key.
    session = await createStripeVerificationSession(
      verificationId
    );
  }

  // Persist the association before returning a hosted URL.
  const associated =
    await associateStripeIdentitySession(
      tutorId,
      verificationId,
      session
    );

  if (
    String(associated.id) !== verificationId ||
    String(associated.tutor_user_id) !== tutorId ||
    associated.provider !== IDENTITY_PROVIDER ||
    associated.environment !== IDENTITY_ENVIRONMENT ||
    associated.provider_session_id !== session.sessionId
  ) {
    throw verificationError(
      "Verification session association could not be confirmed.",
      503
    );
  }

  // Do not return a hosted URL for a completed or closed record.
  if (
    !["pending", "under_review"].includes(
      associated.status
    )
  ) {
    return {
      verificationId,
      status: associated.status,
      providerStatus: associated.provider_status,
      environment: IDENTITY_ENVIRONMENT,
      action: "status_only",
      verificationUrl: null,
    };
  }

  // Do not resume a session if its observed status conflicts
  // with the stored provider status. Reconciliation is required.
  if (
    associated.provider_status !== session.providerStatus
  ) {
    return {
      verificationId,
      status: associated.status,
      providerStatus: associated.provider_status,
      environment: IDENTITY_ENVIRONMENT,
      action: "await_reconciliation",
      verificationUrl: null,
    };
  }

  // Stripe still requires the tutor to complete verification.
  if (session.providerStatus === "requires_input") {
    const verificationUrl =
      validateHostedVerificationUrl(session.hostedUrl);

    if (!verificationUrl) {
      throw verificationError(
        "Verification link is temporarily unavailable.",
        503
      );
    }

    return {
      verificationId,
      status: associated.status,
      providerStatus: session.providerStatus,
      environment: IDENTITY_ENVIRONMENT,
      action: "complete_verification",
      verificationUrl,
    };
  }

  // Stripe is processing the submitted verification.
  if (session.providerStatus === "processing") {
    return {
      verificationId,
      status: associated.status,
      providerStatus: session.providerStatus,
      environment: IDENTITY_ENVIRONMENT,
      action: "await_processing",
      verificationUrl: null,
    };
  }

  // Provider success must be reconciled before local approval.
  if (session.providerStatus === "verified") {
    return {
      verificationId,
      status: associated.status,
      providerStatus: session.providerStatus,
      environment: IDENTITY_ENVIRONMENT,
      action: "await_reconciliation",
      verificationUrl: null,
    };
  }

  // Canceled sessions require reconciliation before restarting.
  if (session.providerStatus === "canceled") {
    return {
      verificationId,
      status: associated.status,
      providerStatus: session.providerStatus,
      environment: IDENTITY_ENVIRONMENT,
      action: "await_reconciliation",
      verificationUrl: null,
    };
  }

  throw verificationError(
    "Unsupported identity verification status.",
    503
  );
}

module.exports = {
  startTutorIdentityVerification,
};

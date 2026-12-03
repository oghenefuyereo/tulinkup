"use strict";

require("dotenv").config();

const {
  verificationError,
} = require("../utils/tutorVerification");

// Restrict identity verification to Stripe test mode.
const IDENTITY_ENVIRONMENT = "test";

// Identify the configured verification provider.
const IDENTITY_PROVIDER = "stripe_identity";

// Check whether the identity verification feature is enabled.
function isStripeIdentityEnabled() {
  return process.env.STRIPE_IDENTITY_ENABLED === "true";
}

// Validate the configured Stripe verification flow.
function getStripeIdentityFlowId() {
  const flowId =
    process.env.STRIPE_IDENTITY_FLOW_ID?.trim();

  if (
    typeof flowId !== "string" ||
    !/^vf_[A-Za-z0-9]+$/.test(flowId)
  ) {
    throw verificationError(
      "Identity verification configuration is unavailable.",
      503
    );
  }

  return flowId;
}

// Retrieve the dedicated Identity webhook signing secret.
function getStripeIdentityWebhookSecret() {
  const secret =
    process.env.STRIPE_IDENTITY_WEBHOOK_SECRET?.trim();

  if (
    typeof secret !== "string" ||
    !/^whsec_[A-Za-z0-9]+$/.test(secret)
  ) {
    throw verificationError(
      "Identity webhook configuration is unavailable.",
      503
    );
  }

  return secret;
}

// Ensure identity verification cannot start prematurely.
function requireStripeIdentityEnabled() {
  if (!isStripeIdentityEnabled()) {
    throw verificationError(
      "Identity verification is currently unavailable.",
      503
    );
  }
}

// Load the existing Stripe client only when needed.
function getStripeIdentityClient() {
  const secretKey =
    process.env.STRIPE_SECRET_KEY?.trim();

  if (
    typeof secretKey !== "string" ||
    !secretKey.startsWith("sk_test_")
  ) {
    throw verificationError(
      "Identity verification requires Stripe test mode.",
      503
    );
  }

  return require("./stripe");
}

// Validate all configuration required to start verification.
function getStripeIdentityConfiguration() {
  requireStripeIdentityEnabled();

  const flowId = getStripeIdentityFlowId();

  // Do not create sessions without webhook configuration.
  getStripeIdentityWebhookSecret();

  return {
    stripe: getStripeIdentityClient(),
    flowId,
    provider: IDENTITY_PROVIDER,
    environment: IDENTITY_ENVIRONMENT,
  };
}

module.exports = {
  IDENTITY_ENVIRONMENT,
  IDENTITY_PROVIDER,
  isStripeIdentityEnabled,
  getStripeIdentityFlowId,
  getStripeIdentityWebhookSecret,
  requireStripeIdentityEnabled,
  getStripeIdentityClient,
  getStripeIdentityConfiguration,
};

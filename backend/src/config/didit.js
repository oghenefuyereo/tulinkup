"use strict";

require("dotenv").config({ quiet: true });

const DIDIT_API_BASE_URL =
  "https://verification.didit.me/v3";

const DIDIT_REQUEST_TIMEOUT_MS = 15000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Read configuration without exposing credentials.
function getDiditConfig() {
  const enabledValue =
    process.env.DIDIT_ENABLED || "false";

  const environment =
    process.env.DIDIT_ENVIRONMENT || "test";

  const apiKey =
    (process.env.DIDIT_API_KEY || "").trim();

  const workflowId =
    (process.env.DIDIT_WORKFLOW_ID || "").trim();

  const applicationId =
    (process.env.DIDIT_APPLICATION_ID || "").trim();

  const webhookSecret =
    (process.env.DIDIT_WEBHOOK_SECRET || "").trim();

  const callbackUrl =
    (process.env.DIDIT_CALLBACK_URL || "").trim();

  if (!["true", "false"].includes(enabledValue)) {
    throw new Error("Invalid DIDIT_ENABLED value.");
  }

  // Live verification is intentionally disabled during development.
  if (environment !== "test") {
    throw new Error(
      "Only the Didit test environment is currently supported."
    );
  }

  if (apiKey && !apiKey.startsWith("sk_test_")) {
    throw new Error("A Didit sandbox API key is required.");
  }

  if (workflowId && !UUID_PATTERN.test(workflowId)) {
    throw new Error("Invalid Didit workflow ID.");
  }

  if (
    applicationId &&
    !UUID_PATTERN.test(applicationId)
  ) {
    throw new Error("Invalid Didit application ID.");
  }

  if (callbackUrl) {
    let parsed;

    try {
      parsed = new URL(callbackUrl);
    } catch {
      throw new Error("Invalid Didit callback URL.");
    }

    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.hash
    ) {
      throw new Error(
        "Didit requires a secure HTTPS callback URL."
      );
    }
  }

  const enabled = enabledValue === "true";

  if (
    enabled &&
    (
      !apiKey ||
      !workflowId ||
      !webhookSecret ||
      !callbackUrl
    )
  ) {
    throw new Error(
      "Didit configuration is incomplete."
    );
  }

  return Object.freeze({
    enabled,
    environment,
    apiKey,
    workflowId,
    applicationId,
    webhookSecret,
    callbackUrl,
    apiBaseUrl: DIDIT_API_BASE_URL,
    requestTimeoutMs: DIDIT_REQUEST_TIMEOUT_MS,
  });
}

// Prevent external requests when verification is disabled.
function requireDiditEnabled() {
  const config = getDiditConfig();

  if (!config.enabled) {
    const error = new Error(
      "Identity verification is currently unavailable."
    );

    error.statusCode = 503;
    throw error;
  }

  return config;
}

module.exports = {
  getDiditConfig,
  requireDiditEnabled,
};

"use strict";

const {
  verificationError,
  validateVerificationId,
} = require("./tutorVerification");

const {
  DIDIT_STATUSES,
} = require("../services/diditService");

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SUPPORTED_WEBHOOK_TYPES = Object.freeze([
  "status.updated",
  "data.updated",
]);

// Validate identifiers without exposing incoming values.
function validateWebhookUuid(value) {
  if (
    typeof value !== "string" ||
    !UUID_PATTERN.test(value)
  ) {
    throw verificationError(
      "Invalid webhook identifier."
    );
  }

  return value;
}

// Extract only the fields needed for reconciliation.
// Call this function after signature authentication.
function parseDiditWebhookEvent(
  payload,
  { applicationId, workflowId } = {}
) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw verificationError("Invalid webhook event.");
  }

  if (
    typeof applicationId !== "string" ||
    !UUID_PATTERN.test(applicationId) ||
    typeof workflowId !== "string" ||
    !UUID_PATTERN.test(workflowId)
  ) {
    throw verificationError(
      "Webhook configuration unavailable.",
      503
    );
  }

  const eventId =
    validateWebhookUuid(payload.event_id);

  const sessionId =
    validateWebhookUuid(payload.session_id);

  const eventApplicationId =
    validateWebhookUuid(payload.application_id);

  const eventWorkflowId =
    validateWebhookUuid(payload.workflow_id);

  if (
    eventApplicationId !== applicationId ||
    eventWorkflowId !== workflowId
  ) {
    throw verificationError(
      "Webhook application or workflow mismatch.",
      403
    );
  }

  if (
    !SUPPORTED_WEBHOOK_TYPES.includes(
      payload.webhook_type
    )
  ) {
    throw verificationError(
      "Unsupported webhook event type."
    );
  }

  if (!DIDIT_STATUSES.includes(payload.status)) {
    throw verificationError(
      "Unsupported verification status."
    );
  }

  if (
    typeof payload.vendor_data !== "string"
  ) {
    throw verificationError(
      "Invalid tutor reference."
    );
  }

  const tutorUserId =
    validateVerificationId(payload.vendor_data);

  if (
    !payload.metadata ||
    typeof payload.metadata !== "object" ||
    Array.isArray(payload.metadata) ||
    !Object.hasOwn(payload.metadata, "attempt_id")
  ) {
    throw verificationError(
      "Missing verification reservation."
    );
  }

  const attemptId =
    validateWebhookUuid(
      payload.metadata.attempt_id
    );

  if (
    !Number.isSafeInteger(payload.workflow_version) ||
    payload.workflow_version < 1
  ) {
    throw verificationError(
      "Invalid workflow version."
    );
  }

  if (
    !Number.isSafeInteger(payload.created_at) ||
    payload.created_at <= 0 ||
    !Number.isSafeInteger(payload.timestamp) ||
    payload.created_at > payload.timestamp
  ) {
    throw verificationError(
      "Invalid webhook creation timestamp."
    );
  }

  const createdAt =
    new Date(payload.created_at * 1000);

  if (!Number.isFinite(createdAt.getTime())) {
    throw verificationError(
      "Invalid webhook creation date."
    );
  }

  // Never return raw decisions, documents, or biometrics.
  return Object.freeze({
    eventId,
    sessionId,
    applicationId: eventApplicationId,
    workflowId: eventWorkflowId,
    workflowVersion: payload.workflow_version,
    eventType: payload.webhook_type,
    providerStatus: payload.status,
    tutorUserId,
    attemptId,
    providerCreatedAt: createdAt.toISOString(),
  });
}

module.exports = {
  SUPPORTED_WEBHOOK_TYPES,
  parseDiditWebhookEvent,
};

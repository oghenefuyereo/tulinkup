"use strict";

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  validateVerificationId,
} = require("../utils/tutorVerification");

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const DIDIT_STATUSES = Object.freeze([
  "Not Started",
  "In Progress",
  "Awaiting User",
  "In Review",
  "Approved",
  "Declined",
  "Resubmitted",
  "Abandoned",
  "Expired",
  "Kyc Expired",
]);

// Return safe errors without exposing provider response data.
class DiditError extends Error {
  constructor(message, code, uncertain = false) {
    super(message);
    this.name = "DiditError";
    this.code = code;
    this.statusCode = 503;
    this.uncertain = uncertain;
  }
}

// Validate provider identifiers before using them.
function validateUuid(value) {
  if (
    typeof value !== "string" ||
    !UUID_PATTERN.test(value)
  ) {
    throw new DiditError(
      "Invalid verification identifier.",
      "INVALID_IDENTIFIER"
    );
  }

  return value;
}

// Accept verification links only from the expected provider.
function validateSessionUrl(value) {
  try {
    if (
      typeof value !== "string" ||
      value.trim() !== value ||
      value.length === 0
    ) {
      throw new Error("Invalid URL");
    }

    const url = new URL(value);

    if (
      url.origin !== "https://verify.didit.me" ||
      url.username ||
      url.password ||
      url.hash ||
      !url.pathname.startsWith("/session/") ||
      url.pathname.slice("/session/".length).length === 0
    ) {
      throw new Error("Invalid URL");
    }

    return url.href;
  } catch {
    throw new DiditError(
      "Invalid verification session URL.",
      "INVALID_PROVIDER_RESPONSE",
      true
    );
  }
}

// Limit session creation responses to 64 KiB.
const MAX_SESSION_RESPONSE_BYTES = 64 * 1024;

// Read a bounded response without buffering unlimited data.
async function readSessionResponse(
  response,
  maxBytes = MAX_SESSION_RESPONSE_BYTES
) {
  const contentLength = response.headers.get("content-length");

  if (
    contentLength !== null &&
    Number(contentLength) > maxBytes
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Provider response exceeds size limit.");
  }

  if (!response.body) {
    throw new Error("Provider response is empty.");
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        throw new Error("Provider response exceeds size limit.");
      }

      chunks.push(Buffer.from(value));
    }

    return JSON.parse(
      Buffer.concat(chunks, totalBytes).toString("utf8")
    );
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

// Send one session creation request without automatic retries.
// A durable database reservation must be claimed before calling this.
async function createVerificationSession({
  tutorUserId,
  attemptId,
}) {
  const config = requireDiditEnabled();

  const userId = validateVerificationId(tutorUserId);
  const reference = validateUuid(attemptId);

  const payload = {
    workflow_id: config.workflowId,
    vendor_data: String(userId),
    callback: config.callbackUrl,
    metadata: {
      attempt_id: reference,
    },
  };

  let response;

  try {
    response = await fetch(
      `${config.apiBaseUrl}/session/`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": config.apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(
          config.requestTimeoutMs
        ),
        redirect: "error",
        cache: "no-store",
      }
    );
  } catch {
    // A network failure does not prove that creation failed.
    throw new DiditError(
      "Verification session outcome requires reconciliation.",
      "SESSION_CREATION_UNCERTAIN",
      true
    );
  }

  // Do not assume an unsuccessful HTTP response means
  // that no external session was created.
  if (response.status !== 201) {
    await response.body?.cancel().catch(() => {});

    throw new DiditError(
      "Verification session could not be confirmed.",
      "SESSION_CREATION_UNCERTAIN",
      true
    );
  }

  let data;

  try {
    data = await readSessionResponse(response);
  } catch {
    throw new DiditError(
      "Verification session response could not be confirmed.",
      "INVALID_PROVIDER_RESPONSE",
      true
    );
  }

  if (
    !data ||
    typeof data !== "object" ||
    typeof data.session_id !== "string" ||
    !UUID_PATTERN.test(data.session_id) ||
    data.workflow_id !== config.workflowId ||
    data.vendor_data !== String(userId) ||
    !DIDIT_STATUSES.includes(data.status)
  ) {
    throw new DiditError(
      "Unexpected verification session response.",
      "INVALID_PROVIDER_RESPONSE",
      true
    );
  }

  // Return only the information required by TuLinkUp.
  // Never return the complete provider response.
  return {
    sessionId: data.session_id,
    status: data.status,
    url: validateSessionUrl(data.url),
    attemptId: reference,
  };
}

// Allow larger, but bounded, decision responses.
const MAX_DECISION_RESPONSE_BYTES = 2 * 1024 * 1024;

// Retrieve a decision directly from the authenticated provider API.
// Expected identifiers must originate from a trusted database record.
async function retrieveAuthenticatedDecision({
  tutorUserId,
  sessionId,
  attemptId,
}, includeContinuation = false) {
  const config = requireDiditEnabled();

  const userId = validateVerificationId(tutorUserId);
  const providerSessionId = validateUuid(sessionId);
  const reference = validateUuid(attemptId);

  let response;

  try {
    response = await fetch(
      `${config.apiBaseUrl}/session/${providerSessionId}/decision/`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "x-api-key": config.apiKey,
        },
        signal: AbortSignal.timeout(
          config.requestTimeoutMs
        ),
        redirect: "error",
        cache: "no-store",
      }
    );
  } catch {
    throw new DiditError(
      "Verification decision is temporarily unavailable.",
      "DECISION_RETRIEVAL_FAILED"
    );
  }

  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});

    throw new DiditError(
      "Verification decision could not be retrieved.",
      "DECISION_RETRIEVAL_FAILED"
    );
  }

  let data;

  try {
    data = await readSessionResponse(
      response,
      MAX_DECISION_RESPONSE_BYTES
    );
  } catch {
    throw new DiditError(
      "Invalid verification decision response.",
      "INVALID_DECISION_RESPONSE"
    );
  }

  // Fail closed when the provider response cannot be
  // associated with the expected verification attempt.
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    data.session_id !== providerSessionId ||
    data.workflow_id !== config.workflowId ||
    data.vendor_data !== String(userId) ||
    !data.metadata ||
    typeof data.metadata !== "object" ||
    Array.isArray(data.metadata) ||
    data.metadata.attempt_id !== reference ||
    !DIDIT_STATUSES.includes(data.status)
  ) {
    throw new DiditError(
      "Verification decision could not be authenticated.",
      "INVALID_DECISION_RESPONSE"
    );
  }

  // Do not return raw identity documents, biometric data,
  // personal details, provider tokens or complete decisions.
  return {
    sessionId: providerSessionId,
    attemptId: reference,
    status: data.status,
    environment: config.environment,
    ...(includeContinuation
      ? {
          verificationUrl:
            RESUMABLE_DIDIT_STATUSES.includes(data.status) &&
            data.session_url
              ? validateSessionUrl(data.session_url)
              : null,
        }
      : {}),
  };
}

// Only explicitly permitted provider states may resume.
const RESUMABLE_DIDIT_STATUSES = Object.freeze([
  "Not Started",
  "In Progress",
  "Awaiting User",
]);

// Preserve the existing sanitized decision response.
async function retrieveVerificationDecision(input) {
  return retrieveAuthenticatedDecision(input);
}

// Retrieve a continuation URL only for an authenticated
// session belonging to the expected tutor and attempt.
async function retrieveVerificationContinuation(input) {
  return retrieveAuthenticatedDecision(input, true);
}

module.exports = {
  DiditError,
  DIDIT_STATUSES,
  createVerificationSession,
  retrieveVerificationDecision,
  retrieveVerificationContinuation,
};

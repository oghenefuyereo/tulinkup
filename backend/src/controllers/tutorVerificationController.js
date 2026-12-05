"use strict";

const {
  listTutorVerifications,
  getTutorVerification,
} = require("../services/tutorVerificationService");

const {
  startDiditVerification,
} = require("../services/diditOrchestrationService");

// Return controlled errors without exposing provider or database details.
function handleVerificationError(res, error) {
  const messages = {
    400: "Invalid verification request.",
    401: "Authentication required.",
    403: "Access denied.",
    404: "Verification not found.",
    409: "Verification is already being processed.",
    429: "Too many verification requests. Please try again later.",
    503: "Verification temporarily unavailable.",
  };

  const allowedCodes = new Set([
    "VERIFICATION_ALREADY_PROCESSING",
    "VERIFICATION_RECONCILIATION_REQUIRED",
    "VERIFICATION_COMMIT_UNCERTAIN",
    "VERIFICATION_CONTINUATION_CHANGED",
  ]);

  const status = Object.hasOwn(messages, error?.statusCode)
    ? Number(error.statusCode)
    : 503;

  const response = {
    success: false,
    message:
      status === 409 &&
      error?.code === "VERIFICATION_CONTINUATION_CHANGED"
        ? "Verification changed during continuation. Refresh your status."
        : messages[status],
  };

  if (allowedCodes.has(error?.code)) {
    response.code = error.code;
  }

  if (status === 503) {
    console.error("Tutor verification request unavailable.");
  }

  return res.status(status).json(response);
}

// Restrict verification operations to authenticated tutors.
function requireVerificationTutor(req, res) {
  res.set("Cache-Control", "no-store");

  if (!req.user?.userId) {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });

    return false;
  }

  if (req.user.role !== "tutor") {
    res.status(403).json({
      success: false,
      message: "Tutor access required.",
    });

    return false;
  }

  return true;
}

// Retrieve the authenticated tutor's verification history.
async function listMyVerifications(req, res) {
  if (!requireVerificationTutor(req, res)) {
    return;
  }

  try {
    const verifications = await listTutorVerifications(
      req.user.userId
    );

    return res.status(200).json({
      success: true,
      verifications,
    });
  } catch (error) {
    return handleVerificationError(res, error);
  }
}

// Retrieve a verification owned by the authenticated tutor.
async function getMyVerification(req, res) {
  if (!requireVerificationTutor(req, res)) {
    return;
  }

  try {
    const verification = await getTutorVerification(
      req.user.userId,
      req.params.id
    );

    if (!verification) {
      return res.status(404).json({
        success: false,
        message: "Verification not found.",
      });
    }

    return res.status(200).json({
      success: true,
      verification,
    });
  } catch (error) {
    return handleVerificationError(res, error);
  }
}

// Start an identity verification for the authenticated tutor.
async function startMyIdentityVerification(req, res) {
  if (!requireVerificationTutor(req, res)) {
    return;
  }

  // The client must not supply a tutor ID or provider settings.
  if (
    req.body !== undefined &&
    (
      req.body === null ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length !== 0
    )
  ) {
    return res.status(400).json({
      success: false,
      message: "Unexpected verification request fields.",
    });
  }

  try {
    const result = await startDiditVerification(
      req.user.userId
    );

    return res.status(result.created ? 201 : 200).json({
      success: true,
      created: result.created,
      environment: "test",
      verification: {
        id: result.verification.id,
        status: result.verification.status,
        creationState: result.verification.creationState,
      },
      verificationUrl: result.verificationUrl,
    });
  } catch (error) {
    return handleVerificationError(res, error);
  }
}

module.exports = {
  listMyVerifications,
  getMyVerification,
  startMyIdentityVerification,
};

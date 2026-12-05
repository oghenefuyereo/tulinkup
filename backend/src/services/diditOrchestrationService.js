"use strict";

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

const {
  createVerificationSession,
  retrieveVerificationContinuation,
} = require("./diditService");

const {
  reserveDiditVerification,
  revalidateDiditContinuation,
  claimDiditReservation,
  associateDiditSession,
  markDiditReservationUncertain,
} = require("./diditReservationService");

// Return only the verification information needed by the caller.
function summarizeVerification(record) {
  return {
    id: record.id,
    status: record.status,
    creationState: record.provider_creation_state,
  };
}

// Coordinate database reservation and external session creation.
async function startDiditVerification(
  tutorUserId,
  database
) {
  const id = validateVerificationId(tutorUserId);

  // Disabled integrations must not create reservations.
  requireDiditEnabled();

  const reservation =
    await reserveDiditVerification(id, database);

  const record = reservation.verification;

  // Resume an associated pending session without creating
  // another provider session or modifying verification status.
  if (
    record.provider_creation_state === "associated" &&
    record.status === "pending" &&
    record.provider === "didit" &&
    record.environment === "test" &&
    String(record.tutor_user_id) === String(id) &&
    record.provider_session_id &&
    record.provider_attempt_id
  ) {
    const continuation =
      await retrieveVerificationContinuation({
        tutorUserId: id,
        sessionId: record.provider_session_id,
        attemptId: record.provider_attempt_id,
      });

    const current = await revalidateDiditContinuation(
      id,
      record,
      database
    );

    return {
      created: false,
      verification: summarizeVerification(current),
      verificationUrl: continuation.verificationUrl,
    };
  }

  // Other existing attempts must never create duplicate sessions.
  if (record.provider_creation_state !== "reserved") {
    return {
      created: false,
      verification: summarizeVerification(record),
      verificationUrl: null,
    };
  }

  const claim = await claimDiditReservation(
    id,
    record.id,
    database
  );

  // Another request may have claimed the same reservation.
  if (!claim.claimed) {
    const error = verificationError(
      "Verification is already being processed.",
      409
    );

    error.code = "VERIFICATION_ALREADY_PROCESSING";

    throw error;
  }

  const claimed = claim.verification;

  try {
    // Contact the provider outside the database transaction.
    const session = await createVerificationSession({
      tutorUserId: id,
      attemptId: claimed.provider_attempt_id,
    });

    // Confirm database association before returning the URL.
    const association = await associateDiditSession(
      id,
      claimed.id,
      session,
      database
    );

    return {
      created: true,
      verification: summarizeVerification(
        association.verification
      ),
      verificationUrl: session.url,
    };
  } catch {
    // Preserve the attempt when the external outcome is uncertain.
    try {
      await markDiditReservationUncertain(
        id,
        claimed.id,
        claimed.provider_attempt_id,
        database
      );
    } catch {
      // A database failure must not trigger another API request.
      // The requesting reservation remains protected.
    }

    const error = verificationError(
      "Verification session requires confirmation.",
      503
    );

    error.code = "VERIFICATION_RECONCILIATION_REQUIRED";

    throw error;
  }
}

module.exports = {
  startDiditVerification,
};

"use strict";

const { randomUUID } = require("node:crypto");

const {
  withTutorVerificationTransaction,
} = require("./tutorVerificationService");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

const MAX_DAILY_RESERVATIONS = 3;
const ENVIRONMENT = "test";

const RESERVATION_COLUMNS = `
  id,
  tutor_user_id,
  verification_type,
  provider,
  environment,
  status,
  provider_attempt_id,
  provider_creation_state,
  provider_session_id,
  provider_status,
  submitted_at,
  updated_at,
  xmin::text AS row_version
`;

// Serialize reservation operations for the same tutor.
async function lockTutorReservation(client, tutorUserId) {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended($1, 0)
     )`,
    [`tutor-verification:${ENVIRONMENT}:${tutorUserId}`]
  );
}

// Create a durable reservation or return the current one.
async function reserveDiditVerification(
  tutorUserId,
  database
) {
  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      await lockTutorReservation(client, id);

      const existing = await client.query(
        `SELECT ${RESERVATION_COLUMNS}
         FROM public.tutor_verifications
         WHERE tutor_user_id = $1
           AND verification_type = 'identity'
           AND environment = $2
           AND status IN (
             'pending',
             'under_review',
             'verified'
           )
         FOR UPDATE`,
        [id, ENVIRONMENT]
      );

      if (existing.rowCount > 0) {
        const record = existing.rows[0];

        if (record.provider !== "didit") {
          throw verificationError(
            "An identity verification already exists.",
            409
          );
        }

        return {
          created: false,
          verification: record,
        };
      }

      // Limit repeated creation of new verification attempts.
      const recent = await client.query(
        `SELECT COUNT(*)::integer AS total
         FROM public.tutor_verifications
         WHERE tutor_user_id = $1
           AND verification_type = 'identity'
           AND provider = 'didit'
           AND environment = $2
           AND submitted_at >= NOW() - INTERVAL '24 hours'`,
        [id, ENVIRONMENT]
      );

      if (
        recent.rows[0].total >= MAX_DAILY_RESERVATIONS
      ) {
        throw verificationError(
          "Verification attempt limit reached. Try again later.",
          429
        );
      }

      const inserted = await client.query(
        `INSERT INTO public.tutor_verifications (
           tutor_user_id,
           verification_type,
           provider,
           environment,
           status,
           provider_attempt_id,
           provider_creation_state
         )
         VALUES (
           $1,
           'identity',
           'didit',
           $2,
           'pending',
           $3,
           'reserved'
         )
         RETURNING ${RESERVATION_COLUMNS}`,
        [id, ENVIRONMENT, randomUUID()]
      );

      const verification = inserted.rows[0];

      // Record the submission in the same transaction.
      await client.query(
        `INSERT INTO public.tutor_verification_events (
           verification_id,
           actor_user_id,
           event_type,
           new_status
         )
         VALUES ($1, $2, 'submitted', 'pending')`,
        [verification.id, id]
      );

      return {
        created: true,
        verification,
      };
    },
    database
  );
}

// Revalidate an existing session after the provider request.
// Never create or modify a reservation during continuation.
async function revalidateDiditContinuation(
  tutorUserId,
  snapshot,
  database
) {
  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      await lockTutorReservation(client, id);

      const result = await client.query(
        `SELECT ${RESERVATION_COLUMNS}
         FROM public.tutor_verifications
         WHERE id = $1
           AND tutor_user_id = $2
           AND verification_type = 'identity'
           AND provider = 'didit'
           AND environment = $3
           AND status = 'pending'
           AND provider_creation_state = 'associated'
           AND provider_session_id = $4
           AND provider_attempt_id = $5
           AND xmin::text = $6
         FOR UPDATE`,
        [
          snapshot.id,
          id,
          ENVIRONMENT,
          snapshot.provider_session_id,
          snapshot.provider_attempt_id,
          snapshot.row_version,
        ]
      );

      if (result.rowCount !== 1) {
        const error = verificationError(
          "Verification changed during continuation. Refresh your status.",
          409
        );

        error.code = "VERIFICATION_CONTINUATION_CHANGED";

        throw error;
      }

      return result.rows[0];
    },
    database
  );
}

// Allow exactly one caller to claim a reserved attempt.
async function claimDiditReservation(
  tutorUserId,
  verificationId,
  database
) {
  const verification =
    validateVerificationId(verificationId);

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      await lockTutorReservation(client, id);

      const claimed = await client.query(
        `UPDATE public.tutor_verifications
         SET provider_creation_state = 'requesting',
             updated_at = NOW()
         WHERE id = $1
           AND tutor_user_id = $2
           AND provider = 'didit'
           AND verification_type = 'identity'
           AND environment = $3
           AND status = 'pending'
           AND provider_creation_state = 'reserved'
           AND provider_session_id IS NULL
         RETURNING ${RESERVATION_COLUMNS}`,
        [verification, id, ENVIRONMENT]
      );

      if (claimed.rowCount === 0) {
        return {
          claimed: false,
          verification: null,
        };
      }

      return {
        claimed: true,
        verification: claimed.rows[0],
      };
    },
    database
  );
}

// Validate provider identifiers before database operations.
function validateProviderUuid(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  ) {
    throw verificationError(
      "Invalid provider identifier.",
      400
    );
  }

  return value;
}

// Associate a confirmed provider session with its original attempt.
// This operation does not grant verified identity status.
async function associateDiditSession(
  tutorUserId,
  verificationId,
  session,
  database
) {
  const verification =
    validateVerificationId(verificationId);

  if (!session || typeof session !== "object") {
    throw verificationError(
      "Verification session required.",
      400
    );
  }

  const attemptId =
    validateProviderUuid(session.attemptId);

  const sessionId =
    validateProviderUuid(session.sessionId);

  const {
    DIDIT_STATUSES,
  } = require("./diditService");

  if (!DIDIT_STATUSES.includes(session.status)) {
    throw verificationError(
      "Invalid provider status.",
      400
    );
  }

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      await lockTutorReservation(client, id);

      const existing = await client.query(
        `SELECT ${RESERVATION_COLUMNS}
         FROM public.tutor_verifications
         WHERE id = $1
           AND tutor_user_id = $2
           AND provider = 'didit'
           AND verification_type = 'identity'
           AND environment = $3
           AND provider_attempt_id = $4
         FOR UPDATE`,
        [verification, id, ENVIRONMENT, attemptId]
      );

      if (existing.rowCount !== 1) {
        throw verificationError(
          "Verification reservation not found.",
          404
        );
      }

      const record = existing.rows[0];

      // Repeated association must not overwrite provider state.
      if (record.provider_creation_state === "associated") {
        if (record.provider_session_id !== sessionId) {
          throw verificationError(
            "Conflicting verification session.",
            409
          );
        }

        return {
          associated: false,
          verification: record,
        };
      }

      const updated = await client.query(
        `UPDATE public.tutor_verifications
         SET provider_session_id = $1,
             provider_status = $2,
             provider_creation_state = 'associated',
             updated_at = NOW()
         WHERE id = $3
           AND tutor_user_id = $4
           AND provider = 'didit'
           AND environment = $5
           AND provider_attempt_id = $6
           AND status = 'pending'
           AND provider_session_id IS NULL
           AND provider_creation_state IN (
             'requesting',
             'uncertain'
           )
         RETURNING ${RESERVATION_COLUMNS}`,
        [
          sessionId,
          session.status,
          verification,
          id,
          ENVIRONMENT,
          attemptId,
        ]
      );

      if (updated.rowCount !== 1) {
        throw verificationError(
          "Verification reservation cannot be associated.",
          409
        );
      }

      return {
        associated: true,
        verification: updated.rows[0],
      };
    },
    database
  );
}

// Preserve an uncertain attempt instead of creating a duplicate.
async function markDiditReservationUncertain(
  tutorUserId,
  verificationId,
  attemptId,
  database
) {
  const verification =
    validateVerificationId(verificationId);

  const attempt =
    validateProviderUuid(attemptId);

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      await lockTutorReservation(client, id);

      const updated = await client.query(
        `UPDATE public.tutor_verifications
         SET provider_creation_state = 'uncertain',
             updated_at = NOW()
         WHERE id = $1
           AND tutor_user_id = $2
           AND provider = 'didit'
           AND verification_type = 'identity'
           AND environment = $3
           AND provider_attempt_id = $4
           AND status = 'pending'
           AND provider_creation_state = 'requesting'
           AND provider_session_id IS NULL
         RETURNING ${RESERVATION_COLUMNS}`,
        [verification, id, ENVIRONMENT, attempt]
      );

      return {
        changed: updated.rowCount === 1,
        verification: updated.rows[0] || null,
      };
    },
    database
  );
}

module.exports = {
  revalidateDiditContinuation,
  reserveDiditVerification,
  claimDiditReservation,
  associateDiditSession,
  markDiditReservationUncertain,
};

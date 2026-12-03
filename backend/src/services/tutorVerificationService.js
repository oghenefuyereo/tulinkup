"use strict";

const pool = require("../config/db");

const {
  IDENTITY_ENVIRONMENT,
  IDENTITY_PROVIDER,
  requireStripeIdentityEnabled,
} = require("../config/stripeIdentity");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

// Confirm that the authenticated account is an active tutor.
async function requireActiveTutor(client, tutorUserId) {
  const id = validateVerificationId(tutorUserId);

  const result = await client.query(
    `SELECT id
     FROM public.users
     WHERE id = $1
       AND role = 'tutor'
       AND account_status = 'active'
     FOR SHARE`,
    [id]
  );

  if (result.rowCount !== 1) {
    throw verificationError(
      "Active tutor access required.",
      403
    );
  }

  return id;
}

// Run tutor verification operations inside a database transaction.
async function withTutorVerificationTransaction(
  tutorUserId,
  callback,
  database = pool
) {
  const id = validateVerificationId(tutorUserId);
  const client = await database.connect();

  let transactionStarted = false;
  let commitStarted = false;
  let releaseError;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    await client.query(
      "SET LOCAL lock_timeout = '5s'"
    );

    await client.query(
      "SET LOCAL statement_timeout = '15s'"
    );

    await client.query(
      "SET LOCAL idle_in_transaction_session_timeout = '30s'"
    );

    await requireActiveTutor(client, id);

    const result = await callback(client, id);

    commitStarted = true;

    const committed = await client.query("COMMIT");

    if (committed.command !== "COMMIT") {
      throw new Error("Transaction commit failed.");
    }

    transactionStarted = false;
    commitStarted = false;

    return result;

  } catch (error) {
    if (commitStarted) {
      releaseError = error;

      const uncertain = verificationError(
        "Verification transaction outcome requires confirmation.",
        503
      );

      uncertain.code = "VERIFICATION_COMMIT_UNCERTAIN";

      throw uncertain;
    }

    if (transactionStarted) {
      try {
        const rolledBack = await client.query("ROLLBACK");

        if (rolledBack.command !== "ROLLBACK") {
          throw new Error("Rollback failed.");
        }
      } catch (rollbackError) {
        releaseError = rollbackError;

        throw verificationError(
          "Verification transaction could not be completed safely.",
          503
        );
      }
    } else {
      releaseError = error;
    }

    throw error;

  } finally {
    client.release(releaseError);
  }
}

// Retrieve a tutor's verification history.
async function listTutorVerifications(
  tutorUserId,
  database = pool
) {
  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      const result = await client.query(
        `SELECT
           id,
           verification_type,
           provider,
           environment,
           provider_status,
           status,
           verified_at,
           submitted_at,
           updated_at,
           reviewed_at,
           expires_at,
           (
             status = 'verified'
             AND verified_at IS NOT NULL
             AND expires_at > NOW()
             AND (
               provider <> 'stripe_identity'
               OR provider_status = 'verified'
             )
           ) AS currently_verified
         FROM public.tutor_verifications
         WHERE tutor_user_id = $1
           AND environment = $2
         ORDER BY submitted_at DESC, id DESC
         LIMIT 100`,
        [id, IDENTITY_ENVIRONMENT]
      );

      return result.rows;
    },
    database
  );
}

// Retrieve one verification belonging to the authenticated tutor.
async function getTutorVerification(
  tutorUserId,
  verificationId,
  database = pool
) {
  const verification = validateVerificationId(
    verificationId
  );

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      const result = await client.query(
        `SELECT
           id,
           verification_type,
           provider,
           environment,
           provider_status,
           status,
           verified_at,
           submitted_at,
           updated_at,
           reviewed_at,
           expires_at,
           (
             status = 'verified'
             AND verified_at IS NOT NULL
             AND expires_at > NOW()
             AND (
               provider <> 'stripe_identity'
               OR provider_status = 'verified'
             )
           ) AS currently_verified
         FROM public.tutor_verifications
         WHERE id = $1
           AND tutor_user_id = $2
           AND environment = $3
         FOR SHARE`,
        [verification, id, IDENTITY_ENVIRONMENT]
      );

      if (result.rowCount !== 1) {
        throw verificationError(
          "Verification not found.",
          404
        );
      }

      // Return document metadata without exposing storage paths.
      const documents = await client.query(
        `SELECT
           id,
           document_type,
           mime_type,
           file_size,
           created_at
         FROM public.tutor_verification_documents
         WHERE verification_id = $1
           AND deleted_at IS NULL
         ORDER BY created_at ASC, id ASC`,
        [verification]
      );

      return {
        ...result.rows[0],
        documents: documents.rows,
      };
    },
    database
  );
}

// Reserve one identity verification record for an active tutor.
// No external Stripe request is made inside this transaction.
async function reserveStripeIdentityVerification(
  tutorUserId,
  database = pool
) {
  requireStripeIdentityEnabled();

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      // Serialize identity verification requests for this tutor.
      await client.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended($1, 0)
         )`,
        [`tutor-verification:${IDENTITY_ENVIRONMENT}:${id}`]
      );

      // Reuse an existing current verification when possible.
      const existing = await client.query(
        `SELECT
           id,
           tutor_user_id,
           provider,
           environment,
           status,
           provider_session_id,
           provider_status,
           submitted_at,
           expires_at,
           (
             expires_at IS NOT NULL
             AND expires_at <= NOW()
           ) AS has_expired,
           (
             submitted_at >
             NOW() - INTERVAL '20 hours'
           ) AS creation_retry_allowed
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
        [id, IDENTITY_ENVIRONMENT]
      );

      if (existing.rowCount > 1) {
        throw verificationError(
          "Conflicting verification records.",
          503
        );
      }

      if (existing.rowCount === 1) {
        const record = existing.rows[0];

        if (record.provider !== IDENTITY_PROVIDER) {
          throw verificationError(
            "An existing identity verification requires review.",
            409
          );
        }

        if (record.status === "verified") {
          throw verificationError(
            record.has_expired
              ? "Your identity verification requires renewal."
              : "Your identity is already verified.",
            409
          );
        }

        // Avoid creating another external session after an
        // uncertain request exceeds our safe retry window.
        if (
          !record.provider_session_id &&
          (
            record.status !== "pending" ||
            !record.creation_retry_allowed
          )
        ) {
          throw verificationError(
            "Your existing verification requires reconciliation.",
            409
          );
        }

        return {
          ...record,
          reused: true,
        };
      }

      // Limit new reservations to reduce repeated attempts.
      const recent = await client.query(
        `SELECT COUNT(*)::integer AS attempts
         FROM public.tutor_verifications
         WHERE tutor_user_id = $1
           AND verification_type = 'identity'
           AND environment = $2
           AND submitted_at >
             NOW() - INTERVAL '24 hours'`,
        [id, IDENTITY_ENVIRONMENT]
      );

      if (recent.rows[0].attempts >= 3) {
        throw verificationError(
          "Verification attempt limit reached. Please try again later.",
          429
        );
      }

      // Reserve a local record before contacting Stripe.
      const inserted = await client.query(
        `INSERT INTO public.tutor_verifications (
           tutor_user_id,
           verification_type,
           provider,
           environment
         )
         VALUES ($1, 'identity', $2, $3)
         RETURNING
           id,
           tutor_user_id,
           provider,
           environment,
           status,
           provider_session_id,
           provider_status,
           submitted_at,
           expires_at`,
        [
          id,
          IDENTITY_PROVIDER,
          IDENTITY_ENVIRONMENT,
        ]
      );

      if (inserted.rowCount !== 1) {
        throw verificationError(
          "Identity verification could not be reserved.",
          503
        );
      }

      const record = inserted.rows[0];

      // Record the reservation in the verification audit history.
      await client.query(
        `INSERT INTO public.tutor_verification_events (
           verification_id,
           actor_user_id,
           event_type,
           new_status
         )
         VALUES ($1, $2, 'submitted', 'pending')`,
        [record.id, id]
      );

      return {
        ...record,
        reused: false,
      };
    },
    database
  );
}

// Associate a trusted Stripe session with its reserved record.
// Only call this method with a response from the Stripe API service.
async function associateStripeIdentitySession(
  tutorUserId,
  verificationId,
  session,
  database = pool
) {
  requireStripeIdentityEnabled();

  const verification =
    validateVerificationId(verificationId);

  const {
    validateStripeSessionId,
    STRIPE_SESSION_STATUSES,
  } = require("./stripeIdentityService");

  if (
    !session ||
    session.provider !== IDENTITY_PROVIDER ||
    session.environment !== IDENTITY_ENVIRONMENT ||
    !STRIPE_SESSION_STATUSES.includes(
      session.providerStatus
    )
  ) {
    throw verificationError(
      "Invalid identity verification response.",
      502
    );
  }

  const sessionId =
    validateStripeSessionId(session.sessionId);

  return withTutorVerificationTransaction(
    tutorUserId,
    async (client, id) => {
      // Use the same lock as the reservation operation.
      await client.query(
        `SELECT pg_advisory_xact_lock(
           hashtextextended($1, 0)
         )`,
        [`tutor-verification:${IDENTITY_ENVIRONMENT}:${id}`]
      );

      // Lock the record and confirm its ownership.
      const existing = await client.query(
        `SELECT
           id,
           tutor_user_id,
           provider,
           environment,
           status,
           provider_session_id,
           provider_status
         FROM public.tutor_verifications
         WHERE id = $1
           AND tutor_user_id = $2
           AND verification_type = 'identity'
           AND provider = $3
           AND environment = $4
         FOR UPDATE`,
        [
          verification,
          id,
          IDENTITY_PROVIDER,
          IDENTITY_ENVIRONMENT,
        ]
      );

      if (existing.rowCount !== 1) {
        throw verificationError(
          "Verification not found.",
          404
        );
      }

      const record = existing.rows[0];

      // Never replace an existing provider session.
      if (record.provider_session_id) {
        if (
          record.provider_session_id !== sessionId
        ) {
          throw verificationError(
            "Conflicting identity verification session.",
            409
          );
        }

        // Repeated association must not overwrite newer status.
        return {
          ...record,
          reused: true,
        };
      }

      // Only pending reservations may receive a new session.
      if (record.status !== "pending") {
        throw verificationError(
          "Verification cannot accept a new session.",
          409
        );
      }

      let updated;

      try {
        updated = await client.query(
          `UPDATE public.tutor_verifications
           SET provider_session_id = $1,
               provider_status = $2,
               updated_at = NOW()
           WHERE id = $3
             AND tutor_user_id = $4
             AND provider = $5
             AND environment = $6
             AND status = 'pending'
             AND provider_session_id IS NULL
           RETURNING
             id,
             tutor_user_id,
             provider,
             environment,
             status,
             provider_session_id,
             provider_status`,
          [
            sessionId,
            session.providerStatus,
            verification,
            id,
            IDENTITY_PROVIDER,
            IDENTITY_ENVIRONMENT,
          ]
        );
      } catch (error) {
        if (error.code === "23505") {
          throw verificationError(
            "Identity verification session conflict.",
            409
          );
        }

        throw error;
      }

      if (updated.rowCount !== 1) {
        throw verificationError(
          "Identity verification association failed.",
          409
        );
      }

      // Do not grant verified status here.
      // Provider reconciliation handles status transitions.
      return {
        ...updated.rows[0],
        reused: false,
      };
    },
    database
  );
}

module.exports = {
  listTutorVerifications,
  getTutorVerification,
  reserveStripeIdentityVerification,
  associateStripeIdentitySession,
};

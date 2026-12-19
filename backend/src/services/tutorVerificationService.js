"use strict";

const pool = require("../config/db");

const IDENTITY_ENVIRONMENT = "test";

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
  database = pool,
  personalApplication = false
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

    if (personalApplication) {
      const account = await client.query(
        "SELECT id FROM public.users WHERE id=$1 AND account_status='active' AND (role='tutor' OR (role='student' AND email_verified_at IS NOT NULL)) FOR SHARE", [id]);
      if (account.rowCount !== 1) throw verificationError("Active educator application access required.", 403);
    } else await requireActiveTutor(client, id);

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
             AND provider = 'manual'
             AND environment = 'live'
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
             AND provider = 'manual'
             AND environment = 'live'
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

function withTutorApplicationTransaction(userId, callback, database) {
  return withTutorVerificationTransaction(userId, callback, database, true);
}
module.exports = {
  withTutorApplicationTransaction,
  listTutorVerifications,
  getTutorVerification,
  withTutorVerificationTransaction,
};

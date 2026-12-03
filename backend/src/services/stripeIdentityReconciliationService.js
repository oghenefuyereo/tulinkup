"use strict";

const pool = require("../config/db");

const {
  IDENTITY_PROVIDER,
  IDENTITY_ENVIRONMENT,
} = require("../config/stripeIdentity");

const {
  verificationError,
} = require("../utils/tutorVerification");

const {
  normalizeStripeIdentityEvent,
} = require("../utils/stripeIdentityEvent");

const {
  retrieveStripeVerificationSession,
} = require("./stripeIdentityService");

const {
  decideStripeIdentityStatus,
} = require("./stripeIdentityStatusService");

// Initial sandbox verification validity policy.
const VERIFICATION_VALIDITY_DAYS = 365;

// Retrieve a snapshot without holding a transaction open.
async function getVerificationSnapshot(database, event) {
  const result = await database.query(
    `SELECT
       id,
       tutor_user_id,
       status,
       provider_session_id,
       provider_status,
       xmin::text AS row_version
     FROM public.tutor_verifications
     WHERE id = $1
       AND provider = $2
       AND environment = $3
       AND verification_type = 'identity'`,
    [
      event.verificationId,
      IDENTITY_PROVIDER,
      IDENTITY_ENVIRONMENT,
    ]
  );

  if (result.rowCount !== 1) {
    throw verificationError(
      "Verification record is unavailable.",
      503
    );
  }

  const record = result.rows[0];

  if (
    record.provider_session_id &&
    record.provider_session_id !== event.providerSessionId
  ) {
    throw verificationError(
      "Identity verification session conflict.",
      409
    );
  }

  return record;
}

// Process a provider event inside an atomic transaction.
// The event must already have passed Stripe signature verification.
async function reconcileStripeIdentityEvent(
  authenticatedEvent,
  database = pool
) {
  // Existing sessions must reconcile even when
  // new verification requests are disabled.

  const event =
    normalizeStripeIdentityEvent(authenticatedEvent);

  if (!event) {
    return { action: "ignored" };
  }

  // Avoid unnecessary Stripe requests for processed events.
  const previous = await database.query(
    `SELECT verification_id, event_type
     FROM public.tutor_verification_provider_events
     WHERE provider = $1
       AND environment = $2
       AND provider_event_id = $3`,
    [
      IDENTITY_PROVIDER,
      IDENTITY_ENVIRONMENT,
      event.providerEventId,
    ]
  );

  if (previous.rowCount === 1) {
    if (
      String(previous.rows[0].verification_id) !==
        event.verificationId ||
      previous.rows[0].event_type !== event.eventType
    ) {
      throw verificationError(
        "Provider event conflict.",
        409
      );
    }

    return { action: "duplicate" };
  }

  const snapshot =
    await getVerificationSnapshot(database, event);

  // Retrieve current provider state outside the transaction.
  const session =
    await retrieveStripeVerificationSession(
      event.verificationId,
      event.providerSessionId
    );

  if (
    session.sessionId !== event.providerSessionId ||
    session.provider !== IDENTITY_PROVIDER ||
    session.environment !== IDENTITY_ENVIRONMENT
  ) {
    throw verificationError(
      "Unexpected identity provider response.",
      502
    );
  }

  const client = await database.connect();

  let transactionStarted = false;
  let commitStarted = false;
  let releaseError;

  // Commit only after all database operations succeed.
  async function commitResult(result) {
    commitStarted = true;

    const committed = await client.query("COMMIT");

    if (committed.command !== "COMMIT") {
      throw new Error("Reconciliation commit failed.");
    }

    transactionStarted = false;
    commitStarted = false;

    return result;
  }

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

    // Follow the same lock order as tutor verification requests.
    const account = await client.query(
      `SELECT id, role, account_status
       FROM public.users
       WHERE id = $1
       FOR SHARE`,
      [snapshot.tutor_user_id]
    );

    if (account.rowCount !== 1) {
      throw verificationError(
        "Verification account unavailable.",
        503
      );
    }

    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtextextended($1, 0)
       )`,
      [
        `tutor-verification:${IDENTITY_ENVIRONMENT}:${snapshot.tutor_user_id}`,
      ]
    );

    const locked = await client.query(
      `SELECT
         id,
         tutor_user_id,
         status,
         provider_session_id,
         provider_status,
         xmin::text AS row_version
       FROM public.tutor_verifications
       WHERE id = $1
         AND tutor_user_id = $2
         AND provider = $3
         AND environment = $4
         AND verification_type = 'identity'
       FOR UPDATE`,
      [
        event.verificationId,
        snapshot.tutor_user_id,
        IDENTITY_PROVIDER,
        IDENTITY_ENVIRONMENT,
      ]
    );

    if (locked.rowCount !== 1) {
      throw verificationError(
        "Verification record unavailable.",
        503
      );
    }

    const record = locked.rows[0];

    // Reject stale snapshots and allow Stripe to retry.
    if (record.row_version !== snapshot.row_version) {
      throw verificationError(
        "Verification changed during reconciliation.",
        503
      );
    }

    if (
      record.provider_session_id &&
      record.provider_session_id !== session.sessionId
    ) {
      throw verificationError(
        "Identity verification session conflict.",
        409
      );
    }

    // Do not approve inactive or non-tutor accounts.
    if (
      account.rows[0].role !== "tutor" ||
      account.rows[0].account_status !== "active"
    ) {
      throw verificationError(
        "Verification account requires review.",
        503
      );
    }

    const decision = decideStripeIdentityStatus(
      record.status,
      session.providerStatus
    );

    // Do not silently overwrite conflicting verified results.
    if (decision.action === "requires_review") {
      throw verificationError(
        "Verified identity requires manual review.",
        503
      );
    }

    // Deduplicate the event inside the transaction.
    const inserted = await client.query(
      `INSERT INTO public.tutor_verification_provider_events (
         verification_id,
         provider,
         environment,
         provider_event_id,
         event_type,
         provider_created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (
         provider,
         environment,
         provider_event_id
       )
       DO NOTHING
       RETURNING id`,
      [
        event.verificationId,
        IDENTITY_PROVIDER,
        IDENTITY_ENVIRONMENT,
        event.providerEventId,
        event.eventType,
        event.providerCreatedAt,
      ]
    );

    if (inserted.rowCount === 0) {
      const duplicate = await client.query(
        `SELECT verification_id, event_type
         FROM public.tutor_verification_provider_events
         WHERE provider = $1
           AND environment = $2
           AND provider_event_id = $3`,
        [
          IDENTITY_PROVIDER,
          IDENTITY_ENVIRONMENT,
          event.providerEventId,
        ]
      );

      if (
        duplicate.rowCount !== 1 ||
        String(duplicate.rows[0].verification_id) !==
          event.verificationId ||
        duplicate.rows[0].event_type !== event.eventType
      ) {
        throw verificationError(
          "Provider event conflict.",
          409
        );
      }

      return await commitResult({
        action: "duplicate",
      });
    }

    // Closed verification records must never reopen.
    if (decision.action === "ignore") {
      return await commitResult({
        action: "ignored_closed_record",
      });
    }

    const updated = await client.query(
      `UPDATE public.tutor_verifications
       SET provider_session_id = $1,
           provider_status = $2,
           status = $3::varchar,
           updated_at = NOW(),
           reviewed_at = CASE
             WHEN $3::varchar = 'pending' THEN NULL
             WHEN status <> $3::varchar THEN NOW()
             ELSE reviewed_at
           END,
           reviewed_by = CASE
             WHEN status <> $3::varchar THEN NULL
             ELSE reviewed_by
           END,
           verified_at = CASE
             WHEN $3::varchar = 'verified'
               AND status <> 'verified'
             THEN NOW()
             ELSE verified_at
           END,
           expires_at = CASE
             WHEN $3::varchar = 'verified'
               AND status <> 'verified'
             THEN NOW() + ($4::integer * INTERVAL '1 day')
             ELSE expires_at
           END
       WHERE id = $5
         AND provider = $6
         AND environment = $7
         AND (
           provider_session_id IS NULL
           OR provider_session_id = $1
         )
       RETURNING id, status, provider_status`,
      [
        session.sessionId,
        session.providerStatus,
        decision.newStatus,
        VERIFICATION_VALIDITY_DAYS,
        event.verificationId,
        IDENTITY_PROVIDER,
        IDENTITY_ENVIRONMENT,
      ]
    );

    if (updated.rowCount !== 1) {
      throw verificationError(
        "Verification reconciliation failed.",
        503
      );
    }

    // Record status changes with their provider event reference.
    if (decision.eventType) {
      await client.query(
        `INSERT INTO public.tutor_verification_events (
           verification_id,
           provider_event_record_id,
           event_type,
           previous_status,
           new_status,
           reason_code
         )
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          event.verificationId,
          inserted.rows[0].id,
          decision.eventType,
          decision.previousStatus,
          decision.newStatus,
          decision.reasonCode,
        ]
      );
    }

    return await commitResult({
      action: decision.action,
      verificationId: event.verificationId,
      status: updated.rows[0].status,
      providerStatus: updated.rows[0].provider_status,
    });

  } catch (error) {
    if (commitStarted) {
      releaseError = error;

      const uncertain = verificationError(
        "Reconciliation outcome requires confirmation.",
        503
      );

      uncertain.code = "VERIFICATION_COMMIT_UNCERTAIN";

      throw uncertain;
    }

    if (transactionStarted) {
      try {
        const rolledBack =
          await client.query("ROLLBACK");

        if (rolledBack.command !== "ROLLBACK") {
          throw new Error("Rollback failed.");
        }
      } catch (rollbackError) {
        releaseError = rollbackError;

        throw verificationError(
          "Reconciliation could not be completed safely.",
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

module.exports = {
  VERIFICATION_VALIDITY_DAYS,
  reconcileStripeIdentityEvent,
};

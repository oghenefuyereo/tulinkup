"use strict";

const { randomUUID } = require("node:crypto");
const pool = require("../config/db");

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  verificationError,
  validateVerificationId,
} = require("../utils/tutorVerification");

const ENVIRONMENT = "test";
const MAX_ATTEMPTS = 10;
const LEASE_SECONDS = 120;
const INITIAL_RETRY_SECONDS = 15;
const MAX_RETRY_SECONDS = 3600;

const ERROR_CODES = new Set([
  "provider_unavailable",
  "database_unavailable",
  "reconciliation_retry",
  "association_pending",
  "verification_unavailable",
  "lease_expired",
  "processing_failed",
]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertQueueEnabled() {
  const config = requireDiditEnabled();

  if (
    config.environment !== ENVIRONMENT ||
    !config.applicationId ||
    !config.workflowId
  ) {
    throw verificationError(
      "Verification queue unavailable.",
      503
    );
  }

  return config;
}

// Use short transactions without external API requests.
async function withQueueTransaction(
  database,
  callback
) {
  const client = await database.connect();

  let transactionStarted = false;
  let committing = false;
  let releaseError;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    await client.query(
      "SET LOCAL lock_timeout = '1s'"
    );

    await client.query(
      "SET LOCAL statement_timeout = '2s'"
    );

    await client.query(
      "SET LOCAL idle_in_transaction_session_timeout = '5s'"
    );

    const result = await callback(client);

    committing = true;

    const committed = await client.query("COMMIT");

    if (committed.command !== "COMMIT") {
      throw new Error("Queue commit unsuccessful.");
    }

    transactionStarted = false;

    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        const rolledBack = await client.query(
          "ROLLBACK"
        );

        if (rolledBack.command !== "ROLLBACK") {
          releaseError = new Error(
            "Queue rollback unsuccessful."
          );
        }
      } catch (rollbackError) {
        releaseError = rollbackError;
      }
    }

    if (committing) {
      releaseError = releaseError || error;

      throw verificationError(
        "Queue commit requires confirmation.",
        503
      );
    }

    throw error;
  } finally {
    client.release(releaseError);
  }
}

// Calculate bounded exponential retry delays.
function getRetryDelaySeconds(attemptCount) {
  if (
    !Number.isInteger(attemptCount) ||
    attemptCount < 1 ||
    attemptCount > MAX_ATTEMPTS
  ) {
    throw verificationError(
      "Invalid queue attempt count.",
      400
    );
  }

  return Math.min(
    MAX_RETRY_SECONDS,
    INITIAL_RETRY_SECONDS *
      (2 ** (attemptCount - 1))
  );
}

// Convert a stored queue row into a safe internal event.
function toInternalEvent(row) {
  return Object.freeze({
    eventId: row.provider_event_id,
    sessionId: row.session_id,
    applicationId: row.application_id,
    workflowId: row.workflow_id,
    workflowVersion: row.workflow_version,
    tutorUserId: String(row.tutor_user_id),
    attemptId: row.attempt_id,
    eventType: row.event_type,
    providerStatus: row.provider_status,
    providerCreatedAt:
      new Date(row.provider_created_at).toISOString(),
  });
}

// Accept only events already authenticated and parsed
// by the internal webhook controller.
async function enqueueDiditEvent(
  event,
  database = pool
) {
  const config = assertQueueEnabled();

  if (
    !event ||
    event.applicationId !== config.applicationId ||
    event.workflowId !== config.workflowId
  ) {
    throw verificationError(
      "Queue event configuration mismatch.",
      403
    );
  }

  const tutorUserId = validateVerificationId(
    event.tutorUserId
  );

  return withQueueTransaction(
    database,
    async client => {
      const inserted = await client.query(
        `INSERT INTO public.didit_webhook_queue (
           environment,
           provider_event_id,
           session_id,
           application_id,
           workflow_id,
           workflow_version,
           tutor_user_id,
           attempt_id,
           event_type,
           provider_status,
           provider_created_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11
         )
         ON CONFLICT (
           environment,
           provider_event_id
         )
         DO NOTHING
         RETURNING id`,
        [
          ENVIRONMENT,
          event.eventId,
          event.sessionId,
          event.applicationId,
          event.workflowId,
          event.workflowVersion,
          tutorUserId,
          event.attemptId,
          event.eventType,
          event.providerStatus,
          event.providerCreatedAt,
        ]
      );

      if (inserted.rowCount === 1) {
        return {
          queueId: String(inserted.rows[0].id),
          duplicate: false,
        };
      }

      const existing = await client.query(
        `SELECT *
         FROM public.didit_webhook_queue
         WHERE environment = $1
           AND provider_event_id = $2`,
        [ENVIRONMENT, event.eventId]
      );

      if (existing.rowCount !== 1) {
        throw verificationError(
          "Queue event requires confirmation.",
          503
        );
      }

      const stored = toInternalEvent(
        existing.rows[0]
      );

      const expected = {
        ...event,
        tutorUserId: String(tutorUserId),
        providerCreatedAt:
          new Date(
            event.providerCreatedAt
          ).toISOString(),
      };

      // A repeated event ID must identify the same event.
      for (const key of Object.keys(stored)) {
        if (stored[key] !== expected[key]) {
          throw verificationError(
            "Queue event identity mismatch.",
            409
          );
        }
      }

      return {
        queueId: String(existing.rows[0].id),
        duplicate: true,
      };
    }
  );
}

// Atomically claim one available event.
// Concurrent workers skip rows already locked.
async function claimDiditEvent(database = pool) {
  assertQueueEnabled();

  const leaseToken = randomUUID();

  return withQueueTransaction(
    database,
    async client => {
      const result = await client.query(
        `WITH candidate AS (
           SELECT id
           FROM public.didit_webhook_queue
           WHERE environment = $1
             AND status = 'pending'
             AND available_at <= clock_timestamp()
             AND attempt_count < $2
           ORDER BY available_at, id
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.didit_webhook_queue AS q
         SET
           status = 'processing',
           attempt_count = q.attempt_count + 1,
           lease_token = $3,
           lease_expires_at =
             clock_timestamp() +
             ($4::integer * INTERVAL '1 second'),
           updated_at = clock_timestamp()
         FROM candidate
         WHERE q.id = candidate.id
         RETURNING q.*`,
        [
          ENVIRONMENT,
          MAX_ATTEMPTS,
          leaseToken,
          LEASE_SECONDS,
        ]
      );

      if (result.rowCount === 0) {
        return null;
      }

      const row = result.rows[0];

      return Object.freeze({
        queueId: String(row.id),
        leaseToken: row.lease_token,
        attemptCount: row.attempt_count,
        leaseExpiresAt:
          new Date(row.lease_expires_at).toISOString(),
        event: toInternalEvent(row),
      });
    }
  );
}

function validateClaim(claim) {
  if (
    !claim ||
    typeof claim.leaseToken !== "string" ||
    !UUID_PATTERN.test(claim.leaseToken)
  ) {
    throw verificationError(
      "Invalid queue lease.",
      400
    );
  }

  return validateVerificationId(claim.queueId);
}

// Complete work only while the caller owns a valid lease.
async function completeDiditEvent(
  claim,
  database = pool
) {
  assertQueueEnabled();

  const queueId = validateClaim(claim);

  return withQueueTransaction(
    database,
    async client => {
      const result = await client.query(
        `UPDATE public.didit_webhook_queue
         SET
           status = 'completed',
           lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = NULL,
           completed_at = clock_timestamp(),
           updated_at = clock_timestamp()
         WHERE id = $1
           AND environment = $2
           AND status = 'processing'
           AND lease_token = $3
           AND lease_expires_at > clock_timestamp()
         RETURNING id`,
        [
          queueId,
          ENVIRONMENT,
          claim.leaseToken,
        ]
      );

      return result.rowCount === 1;
    }
  );
}

// Schedule a retry or retain an exhausted event for review.
async function failDiditEvent(
  claim,
  errorCode,
  database = pool
) {
  assertQueueEnabled();

  const queueId = validateClaim(claim);

  const safeCode = ERROR_CODES.has(errorCode)
    ? errorCode
    : "processing_failed";

  return withQueueTransaction(
    database,
    async client => {
      const result = await client.query(
        `UPDATE public.didit_webhook_queue
         SET
           status = CASE
             WHEN attempt_count >= $4 THEN 'failed'
             ELSE 'pending'
           END,
           available_at =
             clock_timestamp() +
             (
               LEAST(
                 $5::integer,
                 $6::integer *
                   power(2, attempt_count - 1)
               ) * INTERVAL '1 second'
             ),
           lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = $7,
           completed_at = CASE
             WHEN attempt_count >= $4
               THEN clock_timestamp()
             ELSE NULL
           END,
           updated_at = clock_timestamp()
         WHERE id = $1
           AND environment = $2
           AND status = 'processing'
           AND lease_token = $3
           AND lease_expires_at > clock_timestamp()
         RETURNING status`,
        [
          queueId,
          ENVIRONMENT,
          claim.leaseToken,
          MAX_ATTEMPTS,
          MAX_RETRY_SECONDS,
          INITIAL_RETRY_SECONDS,
          safeCode,
        ]
      );

      return result.rowCount === 1
        ? result.rows[0].status
        : null;
    }
  );
}

// Recover a bounded batch of abandoned worker leases.
async function recoverExpiredDiditLeases(
  database = pool
) {
  assertQueueEnabled();

  return withQueueTransaction(
    database,
    async client => {
      const result = await client.query(
        `WITH expired AS (
           SELECT id
           FROM public.didit_webhook_queue
           WHERE environment = $1
             AND status = 'processing'
             AND lease_expires_at <= clock_timestamp()
           ORDER BY lease_expires_at, id
           LIMIT 100
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.didit_webhook_queue AS q
         SET
           status = CASE
             WHEN q.attempt_count >= $2 THEN 'failed'
             ELSE 'pending'
           END,
           available_at = clock_timestamp(),
           lease_token = NULL,
           lease_expires_at = NULL,
           last_error_code = 'lease_expired',
           completed_at = CASE
             WHEN q.attempt_count >= $2
               THEN clock_timestamp()
             ELSE NULL
           END,
           updated_at = clock_timestamp()
         FROM expired
         WHERE q.id = expired.id
         RETURNING q.status`,
        [ENVIRONMENT, MAX_ATTEMPTS]
      );

      return {
        recovered: result.rows.filter(
          row => row.status === "pending"
        ).length,
        failed: result.rows.filter(
          row => row.status === "failed"
        ).length,
      };
    }
  );
}

module.exports = {
  MAX_ATTEMPTS,
  LEASE_SECONDS,
  getRetryDelaySeconds,
  enqueueDiditEvent,
  claimDiditEvent,
  completeDiditEvent,
  failDiditEvent,
  recoverExpiredDiditLeases,
};

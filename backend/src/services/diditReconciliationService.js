"use strict";

const {
  withTutorVerificationTransaction,
} = require("./tutorVerificationService");

const {
  retrieveVerificationDecision,
} = require("./diditService");

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  TEST_VALIDITY_DAYS,
  resolveAuthoritativeDecision,
} = require("./diditDecisionPolicy");

const {
  verificationError,
} = require("../utils/tutorVerification");

const ENVIRONMENT = "test";

// Use the same lock as the reservation service.
async function lockTutor(client, tutorUserId) {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended($1, 0)
     )`,
    [`tutor-verification:${ENVIRONMENT}:${tutorUserId}`]
  );
}

// Match an authenticated event to its existing reservation.
async function loadVerification(client, tutorUserId, event) {
  const result = await client.query(
    `SELECT
       id,
       status,
       provider_status,
       provider_session_id,
       provider_creation_state,
       xmin::text AS row_version
     FROM public.tutor_verifications
     WHERE tutor_user_id = $1
       AND provider_attempt_id = $2
       AND verification_type = 'identity'
       AND provider = 'didit'
       AND environment = $3
     FOR UPDATE`,
    [tutorUserId, event.attemptId, ENVIRONMENT]
  );

  if (result.rowCount !== 1) {
    throw verificationError(
      "Verification reservation not found.",
      404
    );
  }

  const record = result.rows[0];

  // An existing association must match the original session.
  const associated =
    record.provider_creation_state === "associated" &&
    record.provider_session_id === event.sessionId;

  // Interrupted requests may be recovered only after
  // retrieving and validating the authoritative decision.
  const recoverable =
    record.status === "pending" &&
    record.provider_session_id === null &&
    ["requesting", "uncertain"].includes(
      record.provider_creation_state
    );

  if (!associated && !recoverable) {
    throw verificationError(
      "Verification session association requires confirmation.",
      409
    );
  }

  return record;
}

// Detect previously processed provider events.
async function isProcessed(client, event, verificationId) {
  const result = await client.query(
    `SELECT verification_id
     FROM public.tutor_verification_provider_events
     WHERE provider = 'didit'
       AND environment = $1
       AND provider_event_id = $2`,
    [ENVIRONMENT, event.eventId]
  );

  if (result.rowCount === 0) {
    return false;
  }

  if (
    String(result.rows[0].verification_id) !==
    String(verificationId)
  ) {
    throw verificationError(
      "Provider event association mismatch.",
      409
    );
  }

  return true;
}

// Accept only authenticated and validated internal events.
// Never expose this function directly as a public endpoint.
async function reconcileDiditEvent(event, database) {
  const config = requireDiditEnabled();

  if (
    !event ||
    config.environment !== ENVIRONMENT ||
    !config.applicationId ||
    event.applicationId !== config.applicationId ||
    event.workflowId !== config.workflowId
  ) {
    throw verificationError(
      "Verification event configuration mismatch.",
      403
    );
  }

  // Phase one: capture the current database row version.
  const snapshot = await withTutorVerificationTransaction(
    event.tutorUserId,
    async (client, tutorUserId) => {
      await lockTutor(client, tutorUserId);

      const record = await loadVerification(
        client,
        tutorUserId,
        event
      );

      const duplicate = await isProcessed(
        client,
        event,
        record.id
      );

      return { record, duplicate };
    },
    database
  );

  if (snapshot.duplicate) {
    return {
      duplicate: true,
      changed: false,
    };
  }

  // Do not hold database locks during external API requests.
  const decision = await retrieveVerificationDecision({
    tutorUserId: event.tutorUserId,
    sessionId: event.sessionId,
    attemptId: event.attemptId,
  });

  if (
    decision.environment !== ENVIRONMENT ||
    decision.sessionId !== event.sessionId ||
    decision.attemptId !== event.attemptId
  ) {
    throw verificationError(
      "Verification decision mismatch.",
      409
    );
  }

  // Phase two: atomically apply the authoritative decision.
  return withTutorVerificationTransaction(
    event.tutorUserId,
    async (client, tutorUserId) => {
      await lockTutor(client, tutorUserId);

      const current = await loadVerification(
        client,
        tutorUserId,
        event
      );

      if (
        await isProcessed(client, event, current.id)
      ) {
        return {
          duplicate: true,
          changed: false,
        };
      }

      // Reject responses obtained before another update.
      if (
        current.id !== snapshot.record.id ||
        current.row_version !== snapshot.record.row_version
      ) {
        const error = verificationError(
          "Verification changed during reconciliation.",
          503
        );

        error.code = "VERIFICATION_RECONCILIATION_RETRY";

        throw error;
      }

      const policy = resolveAuthoritativeDecision(
        current.status,
        decision.status
      );

      const recorded = await client.query(
        `INSERT INTO public.tutor_verification_provider_events (
           verification_id,
           provider,
           environment,
           provider_event_id,
           event_type,
           provider_created_at
         )
         VALUES ($1, 'didit', $2, $3, $4, $5)
         ON CONFLICT (
           provider,
           environment,
           provider_event_id
         )
         DO NOTHING
         RETURNING id`,
        [
          current.id,
          ENVIRONMENT,
          event.eventId,
          event.eventType,
          event.providerCreatedAt,
        ]
      );

      if (recorded.rowCount !== 1) {
        if (
          await isProcessed(client, event, current.id)
        ) {
          return {
            duplicate: true,
            changed: false,
          };
        }

        throw verificationError(
          "Provider event could not be recorded.",
          503
        );
      }

      // Update even unchanged decisions to advance the
      // row version and invalidate concurrent snapshots.
      const updated = await client.query(
        `UPDATE public.tutor_verifications
         SET
           status = $2::varchar,
           provider_status = $3,
           provider_session_id = $8,
           provider_creation_state = 'associated',
           updated_at = clock_timestamp(),
           reviewed_at = CASE
             WHEN $2::varchar = 'pending' THEN NULL
             WHEN $4 THEN NOW()
             ELSE reviewed_at
           END,
           reviewed_by = CASE
             WHEN $4 THEN NULL
             ELSE reviewed_by
           END,
           verified_at = CASE
             WHEN $5 THEN NOW()
             ELSE verified_at
           END,
           expires_at = CASE
             WHEN $5 THEN
               NOW() + ($6::integer * INTERVAL '1 day')
             ELSE expires_at
           END
         WHERE id = $1
           AND xmin::text = $7
         RETURNING id, status`,
        [
          current.id,
          policy.nextStatus,
          decision.status,
          policy.changed,
          policy.grantVerification,
          TEST_VALIDITY_DAYS,
          current.row_version,
          decision.sessionId,
        ]
      );

      if (updated.rowCount !== 1) {
        throw verificationError(
          "Verification update requires retry.",
          503
        );
      }

      if (policy.changed) {
        const audit = await client.query(
          `INSERT INTO public.tutor_verification_events (
             verification_id,
             actor_user_id,
             event_type,
             previous_status,
             new_status,
             provider_event_record_id
           )
           VALUES ($1, NULL, $2, $3, $4, $5)
           RETURNING id`,
          [
            current.id,
            policy.auditEventType,
            policy.previousStatus,
            policy.nextStatus,
            recorded.rows[0].id,
          ]
        );

        if (audit.rowCount !== 1) {
          throw verificationError(
            "Verification audit could not be recorded.",
            503
          );
        }
      }

      return {
        duplicate: false,
        changed: policy.changed,
        verificationId: String(current.id),
        status: policy.nextStatus,
        environment: ENVIRONMENT,
      };
    },
    database
  );
}

module.exports = {
  reconcileDiditEvent,
};

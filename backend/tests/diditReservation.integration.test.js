"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

// Connect exclusively to the isolated local database.
const socket = process.env.DIDIT_TEST_SOCKET;
if (socket && !path.isAbsolute(socket)) throw new Error("Expected a local PostgreSQL socket directory.");

const admin = new Pool({
  host: socket || path.join(
    process.env.HOME,
    "Developer/tulinkup-messaging-test"
  ),
  port: 55439,
  database: "tulinkup_didit_test",
  user: "messaging_test_admin",
  ssl: false,
  max: 10,
  connectionTimeoutMillis: 5000,
});

// Execute application queries using restricted permissions.
const database = {
  async connect() {
    const client = await admin.connect();

    try {
      await client.query("SET ROLE tulinkup_backend");
      return client;
    } catch (error) {
      client.release(error);
      throw error;
    }
  },
};

// Prevent the application from loading its production pool.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: database,
};

global.fetch = async () => {
  throw new Error("External API requests are prohibited.");
};

const {
  reserveDiditVerification,
  claimDiditReservation,
  associateDiditSession,
  markDiditReservationUncertain,
} = require("../src/services/diditReservationService");

let prepared = false;
let firstReservation;
let concurrentReservation;

async function adminQuery(sql, values = []) {
  const client = await admin.connect();

  try {
    await client.query("RESET ROLE");
    return await client.query(sql, values);
  } finally {
    client.release();
  }
}

before(async () => {
  const result = await adminQuery(`
    SELECT current_database() AS database,
      (SELECT COUNT(*) FROM public.users)::int AS users,
      (SELECT COUNT(*) FROM public.tutor_verifications)::int
        AS verifications
  `);

  assert.equal(
    result.rows[0].database,
    "tulinkup_didit_test"
  );

  assert.equal(result.rows[0].users, 0);
  assert.equal(result.rows[0].verifications, 0);

  await adminQuery(`
    INSERT INTO public.users (
      id, full_name, email, password_hash,
      role, account_status
    )
    VALUES
      (9001, 'Test Tutor One', 't1@example.invalid',
       'synthetic', 'tutor', 'active'),
      (9002, 'Test Tutor Two', 't2@example.invalid',
       'synthetic', 'tutor', 'active'),
      (9003, 'Test Student', 's1@example.invalid',
       'synthetic', 'student', 'active'),
      (9004, 'Suspended Tutor', 't3@example.invalid',
       'synthetic', 'tutor', 'suspended'),
      (9005, 'Rate Limit Tutor', 't4@example.invalid',
       'synthetic', 'tutor', 'active'),
      (9006, 'Background Tutor', 't5@example.invalid',
       'synthetic', 'tutor', 'active')
  `);

  prepared = true;
});

after(async () => {
  try {
    if (prepared) {
      await adminQuery(`
        DELETE FROM public.tutor_verification_events
        WHERE verification_id IN (
          SELECT id FROM public.tutor_verifications
          WHERE tutor_user_id BETWEEN 9001 AND 9006
        )
      `);

      await adminQuery(`
        DELETE FROM public.tutor_verifications
        WHERE tutor_user_id BETWEEN 9001 AND 9006
      `);

      await adminQuery(`
        DELETE FROM public.users
        WHERE id BETWEEN 9001 AND 9006
      `);

      const result = await adminQuery(`
        SELECT
          (SELECT COUNT(*) FROM public.users)::int AS users,
          (SELECT COUNT(*) FROM public.tutor_verifications)::int
            AS verifications,
          (SELECT COUNT(*) FROM public.tutor_verification_events)::int
            AS events
      `);

      assert.deepEqual(result.rows[0], {
        users: 0,
        verifications: 0,
        events: 0,
      });

      console.log("PASS: Synthetic test records removed.");
    }
  } finally {
    await admin.end();
  }
});

test("Creates a durable Didit reservation", async () => {
  firstReservation =
    await reserveDiditVerification("9001", database);

  assert.equal(firstReservation.created, true);

  const record = firstReservation.verification;

  assert.equal(record.provider, "didit");
  assert.equal(record.environment, "test");
  assert.equal(record.status, "pending");
  assert.equal(record.provider_creation_state, "reserved");
  assert.equal(record.provider_session_id, null);
  assert.ok(record.provider_attempt_id);
});

test("Reuses an existing reservation", async () => {
  const result =
    await reserveDiditVerification("9001", database);

  assert.equal(result.created, false);

  assert.equal(
    result.verification.id,
    firstReservation.verification.id
  );

  assert.equal(
    result.verification.provider_attempt_id,
    firstReservation.verification.provider_attempt_id
  );
});

test("Concurrent requests create only one reservation", async () => {
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      reserveDiditVerification("9002", database)
    )
  );

  assert.equal(
    results.filter(result => result.created).length,
    1
  );

  assert.equal(
    new Set(
      results.map(result => result.verification.id)
    ).size,
    1
  );

  concurrentReservation = results[0].verification;
});

test("Concurrent claims succeed exactly once", async () => {
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      claimDiditReservation(
        "9002",
        concurrentReservation.id,
        database
      )
    )
  );

  const successful =
    results.filter(result => result.claimed);

  assert.equal(successful.length, 1);

  assert.equal(
    successful[0].verification.provider_creation_state,
    "requesting"
  );
});

test("Repeated claims are rejected", async () => {
  const result = await claimDiditReservation(
    "9002",
    concurrentReservation.id,
    database
  );

  assert.equal(result.claimed, false);
});

test("Students cannot reserve verification", async () => {
  await assert.rejects(
    () => reserveDiditVerification("9003", database),
    { statusCode: 403 }
  );
});

test("Suspended tutors cannot reserve verification", async () => {
  await assert.rejects(
    () => reserveDiditVerification("9004", database),
    { statusCode: 403 }
  );
});

test("Tutors cannot claim another tutor's reservation", async () => {
  const result = await claimDiditReservation(
    "9002",
    firstReservation.verification.id,
    database
  );

  assert.equal(result.claimed, false);
});

test("Invalid tutor IDs are rejected", async () => {
  await assert.rejects(
    () => reserveDiditVerification("-1", database),
    { statusCode: 400 }
  );
});

test("Submission audit event is recorded once", async () => {
  const result = await adminQuery(`
    SELECT COUNT(*)::int AS total
    FROM public.tutor_verification_events
    WHERE verification_id = $1
      AND actor_user_id = 9001
      AND event_type = 'submitted'
      AND new_status = 'pending'
  `, [firstReservation.verification.id]);

  assert.equal(result.rows[0].total, 1);
});

test("Daily reservation limit is enforced", async () => {
  for (let index = 0; index < 3; index++) {
    await adminQuery(`
      INSERT INTO public.tutor_verifications (
        tutor_user_id,
        verification_type,
        provider,
        environment,
        status,
        provider_attempt_id,
        provider_creation_state,
        provider_failure_code,
        reviewed_at
      )
      VALUES (
        9005,
        'identity',
        'didit',
        'test',
        'requires_resubmission',
        $1,
        'failed',
        'request_not_sent',
        NOW()
      )
    `, [randomUUID()]);
  }

  await assert.rejects(
    () => reserveDiditVerification("9005", database),
    { statusCode: 429 }
  );
});

test("Manual background verification remains independent", async () => {
  await adminQuery(`
    INSERT INTO public.tutor_verifications (
      tutor_user_id,
      verification_type,
      provider,
      environment,
      status
    )
    VALUES (
      9006, 'background', 'manual', 'test', 'pending'
    )
  `);

  const result =
    await reserveDiditVerification("9006", database);

  assert.equal(result.created, true);

  const records = await adminQuery(`
    SELECT verification_type, provider
    FROM public.tutor_verifications
    WHERE tutor_user_id = 9006
    ORDER BY verification_type
  `);

  assert.deepEqual(records.rows, [
    {
      verification_type: "background",
      provider: "manual",
    },
    {
      verification_type: "identity",
      provider: "didit",
    },
  ]);
});

test("Uncertain reservations prevent duplicate attempts", async () => {
  await adminQuery(`
    UPDATE public.tutor_verifications
    SET provider_creation_state = 'uncertain'
    WHERE id = $1
      AND provider_creation_state = 'requesting'
  `, [concurrentReservation.id]);

  const result =
    await reserveDiditVerification("9002", database);

  assert.equal(result.created, false);

  assert.equal(
    result.verification.id,
    concurrentReservation.id
  );

  assert.equal(
    result.verification.provider_creation_state,
    "uncertain"
  );

  const claim = await claimDiditReservation(
    "9002",
    concurrentReservation.id,
    database
  );

  assert.equal(claim.claimed, false);
});


let confirmedSession;

test("Associates a claimed verification session", async () => {
  const record = firstReservation.verification;

  const claim = await claimDiditReservation(
    "9001", record.id, database
  );

  assert.equal(claim.claimed, true);

  confirmedSession = {
    attemptId: record.provider_attempt_id,
    sessionId: randomUUID(),
    status: "Not Started",
  };

  const result = await associateDiditSession(
    "9001", record.id, confirmedSession, database
  );

  assert.equal(result.associated, true);
  assert.equal(
    result.verification.provider_creation_state,
    "associated"
  );
  assert.equal(
    result.verification.provider_session_id,
    confirmedSession.sessionId
  );
  assert.equal(result.verification.status, "pending");
});

test("Repeated association is idempotent", async () => {
  const result = await associateDiditSession(
    "9001",
    firstReservation.verification.id,
    confirmedSession,
    database
  );

  assert.equal(result.associated, false);
  assert.equal(
    result.verification.provider_session_id,
    confirmedSession.sessionId
  );
});

test("Rejects a conflicting provider session", async () => {
  await assert.rejects(
    () => associateDiditSession(
      "9001",
      firstReservation.verification.id,
      {
        ...confirmedSession,
        sessionId: randomUUID(),
      },
      database
    ),
    { statusCode: 409 }
  );
});

test("Rejects an incorrect attempt identifier", async () => {
  await assert.rejects(
    () => associateDiditSession(
      "9001",
      firstReservation.verification.id,
      {
        ...confirmedSession,
        attemptId: randomUUID(),
      },
      database
    ),
    { statusCode: 404 }
  );
});

test("Rejects cross-account session association", async () => {
  await assert.rejects(
    () => associateDiditSession(
      "9002",
      firstReservation.verification.id,
      confirmedSession,
      database
    ),
    { statusCode: 404 }
  );
});

test("Rejects unsupported provider status", async () => {
  await assert.rejects(
    () => associateDiditSession(
      "9001",
      firstReservation.verification.id,
      {
        ...confirmedSession,
        status: "Invalid",
      },
      database
    ),
    { statusCode: 400 }
  );
});

test("Recovers an uncertain reservation", async () => {
  const result = await associateDiditSession(
    "9002",
    concurrentReservation.id,
    {
      attemptId:
        concurrentReservation.provider_attempt_id,
      sessionId: randomUUID(),
      status: "In Progress",
    },
    database
  );

  assert.equal(result.associated, true);
  assert.equal(
    result.verification.provider_creation_state,
    "associated"
  );
});

test("Associated sessions cannot become uncertain", async () => {
  const result = await markDiditReservationUncertain(
    "9001",
    firstReservation.verification.id,
    confirmedSession.attemptId,
    database
  );

  assert.equal(result.changed, false);
});

test("Unclaimed reservations cannot be associated", async () => {
  const { verification } =
    await reserveDiditVerification("9006", database);

  await assert.rejects(
    () => associateDiditSession(
      "9006",
      verification.id,
      {
        attemptId: verification.provider_attempt_id,
        sessionId: randomUUID(),
        status: "Not Started",
      },
      database
    ),
    { statusCode: 409 }
  );
});

test("Claimed reservations can become uncertain", async () => {
  const { verification } =
    await reserveDiditVerification("9006", database);

  const claim = await claimDiditReservation(
    "9006", verification.id, database
  );

  assert.equal(claim.claimed, true);

  const result = await markDiditReservationUncertain(
    "9006",
    verification.id,
    verification.provider_attempt_id,
    database
  );

  assert.equal(result.changed, true);
  assert.equal(
    result.verification.provider_creation_state,
    "uncertain"
  );
});

test("Repeated uncertainty updates are harmless", async () => {
  const { verification } =
    await reserveDiditVerification("9006", database);

  const result = await markDiditReservationUncertain(
    "9006",
    verification.id,
    verification.provider_attempt_id,
    database
  );

  assert.equal(result.changed, false);
});

test("Provider approval alone does not grant verified status", async () => {
  const { verification } =
    await reserveDiditVerification("9006", database);

  const result = await associateDiditSession(
    "9006",
    verification.id,
    {
      attemptId: verification.provider_attempt_id,
      sessionId: randomUUID(),
      status: "Approved",
    },
    database
  );

  assert.equal(result.associated, true);
  assert.equal(result.verification.provider_status, "Approved");
  assert.equal(result.verification.status, "pending");
});


// ===== DIDIT ORCHESTRATION TESTS =====

const {
  startDiditVerification,
} = require("../src/services/diditOrchestrationService");

const workflowId =
  "11111111-1111-4111-8111-111111111111";

let providerCalls = 0;
let providerCreationCalls = 0;
let providerContinuationCalls = 0;
let providerFailure = false;

let continuationStatus = "In Progress";
let continuationUrl =
  "https://verify.didit.me/session/mock-token";

let continuationHook = null;

const mockSessions = new Map();

function configureMockDidit(enabled = true) {
  process.env.DIDIT_ENABLED = String(enabled);
  process.env.DIDIT_ENVIRONMENT = "test";
  process.env.DIDIT_API_KEY = "sk_test_mock_only";
  process.env.DIDIT_WORKFLOW_ID = workflowId;
  process.env.DIDIT_WEBHOOK_SECRET = "mock_secret";
  process.env.DIDIT_CALLBACK_URL =
    "https://example.invalid/verification";

  global.fetch = async (url, options) => {
    providerCalls++;

    assert.equal(
      options.headers["x-api-key"],
      "sk_test_mock_only"
    );

    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");

    if (options.method === "GET") {
      providerContinuationCalls++;

      const match = String(url).match(
        /^https:\/\/verification\.didit\.me\/v3\/session\/([a-f0-9-]+)\/decision\/$/
      );

      assert.ok(match);
      assert.equal(options.body, undefined);

      const session = mockSessions.get(match[1]);

      assert.ok(session);

      if (providerFailure) {
        throw new Error("Simulated network failure");
      }

      if (continuationHook) {
        await continuationHook(session);
      }

      return new Response(
        JSON.stringify({
          ...session,
          status: continuationStatus,
          session_url: continuationUrl,
          session_token: "private-mock-token",
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
          },
        }
      );
    }

    providerCreationCalls++;

    assert.equal(
      String(url),
      "https://verification.didit.me/v3/session/"
    );

    assert.equal(options.method, "POST");

    const payload = JSON.parse(options.body);

    assert.equal(payload.workflow_id, workflowId);
    assert.ok(payload.metadata.attempt_id);

    if (providerFailure) {
      throw new Error("Simulated network failure");
    }

    const sessionId = randomUUID();

    mockSessions.set(sessionId, {
      session_id: sessionId,
      workflow_id: workflowId,
      vendor_data: payload.vendor_data,
      metadata: {
        attempt_id: payload.metadata.attempt_id,
      },
    });

    return new Response(
      JSON.stringify({
        session_id: sessionId,
        workflow_id: workflowId,
        vendor_data: payload.vendor_data,
        status: "Not Started",
        url: "https://verify.didit.me/session/mock-token",
        session_token: "private-mock-token",
      }),
      {
        status: 201,
        headers: {
          "Content-Type": "application/json",
        },
      }
    );
  };
}

async function resetOrchestrationFixtures() {
  await adminQuery(`
    DELETE FROM public.tutor_verification_events
    WHERE verification_id IN (
      SELECT id FROM public.tutor_verifications
      WHERE tutor_user_id IN (9001, 9002)
    )
  `);

  await adminQuery(`
    DELETE FROM public.tutor_verifications
    WHERE tutor_user_id IN (9001, 9002)
  `);
}

test("Disabled orchestration creates no reservation", async () => {
  await resetOrchestrationFixtures();

  providerCalls = 0;
  configureMockDidit(false);

  await assert.rejects(
    () => startDiditVerification("9001", database),
    { statusCode: 503 }
  );

  const result = await adminQuery(`
    SELECT COUNT(*)::int AS total
    FROM public.tutor_verifications
    WHERE tutor_user_id = 9001
  `);

  assert.equal(result.rows[0].total, 0);
  assert.equal(providerCalls, 0);
});

test("Orchestration creates and associates a session", async () => {
  configureMockDidit();
  providerCalls = 0;
  providerFailure = false;

  const result =
    await startDiditVerification("9001", database);

  assert.equal(result.created, true);
  assert.equal(result.verification.status, "pending");
  assert.equal(
    result.verification.creationState,
    "associated"
  );

  assert.equal(
    result.verificationUrl,
    "https://verify.didit.me/session/mock-token"
  );

  assert.equal(providerCalls, 1);

  const stored = await adminQuery(`
    SELECT provider_session_id, provider_creation_state
    FROM public.tutor_verifications
    WHERE id = $1
  `, [result.verification.id]);

  assert.ok(stored.rows[0].provider_session_id);
  assert.equal(
    stored.rows[0].provider_creation_state,
    "associated"
  );

  assert.equal(
    JSON.stringify(result).includes("private-mock-token"),
    false
  );
});

test("Existing sessions resume without duplicate creation", async () => {
  const previousCreationCalls = providerCreationCalls;
  const previousContinuationCalls =
    providerContinuationCalls;

  const result =
    await startDiditVerification("9001", database);

  assert.equal(result.created, false);

  assert.equal(
    result.verificationUrl,
    "https://verify.didit.me/session/mock-token"
  );

  assert.equal(
    providerCreationCalls,
    previousCreationCalls
  );

  assert.equal(
    providerContinuationCalls,
    previousContinuationCalls + 1
  );

  assert.equal(
    JSON.stringify(result).includes("private-mock-token"),
    false
  );
});

test("Repeated continuation never creates another session", async () => {
  const previousCreationCalls = providerCreationCalls;
  const previousContinuationCalls =
    providerContinuationCalls;

  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      startDiditVerification("9001", database)
    )
  );

  for (const result of results) {
    assert.equal(result.created, false);
    assert.equal(
      result.verificationUrl,
      continuationUrl
    );
  }

  assert.equal(
    providerCreationCalls,
    previousCreationCalls
  );

  assert.equal(
    providerContinuationCalls,
    previousContinuationCalls + 5
  );
});

test("Completed provider sessions cannot resume", async () => {
  continuationStatus = "Approved";

  try {
    const result =
      await startDiditVerification("9001", database);

    assert.equal(result.created, false);
    assert.equal(result.verificationUrl, null);
    assert.equal(result.verification.status, "pending");
  } finally {
    continuationStatus = "In Progress";
  }
});

test("Missing continuation URL is handled safely", async () => {
  const originalUrl = continuationUrl;
  continuationUrl = undefined;

  try {
    const result =
      await startDiditVerification("9001", database);

    assert.equal(result.created, false);
    assert.equal(result.verificationUrl, null);
  } finally {
    continuationUrl = originalUrl;
  }
});

test("Continuation failure preserves the associated session", async () => {
  const previousCreationCalls = providerCreationCalls;

  providerFailure = true;

  try {
    await assert.rejects(
      () => startDiditVerification("9001", database),
      { code: "DECISION_RETRIEVAL_FAILED" }
    );
  } finally {
    providerFailure = false;
  }

  const stored = await adminQuery(`
    SELECT provider_creation_state, provider_session_id
    FROM public.tutor_verifications
    WHERE tutor_user_id = 9001
  `);

  assert.equal(stored.rowCount, 1);

  assert.equal(
    stored.rows[0].provider_creation_state,
    "associated"
  );

  assert.ok(stored.rows[0].provider_session_id);

  assert.equal(
    providerCreationCalls,
    previousCreationCalls
  );
});

test("Changed row version prevents stale continuation", async () => {
  continuationHook = async () => {
    await adminQuery(`
      UPDATE public.tutor_verifications
      SET updated_at = clock_timestamp()
      WHERE tutor_user_id = 9001
        AND environment = 'test'
        AND provider_creation_state = 'associated'
    `);
  };

  try {
    await assert.rejects(
      () => startDiditVerification("9001", database),
      {
        statusCode: 409,
        code: "VERIFICATION_CONTINUATION_CHANGED",
      }
    );
  } finally {
    continuationHook = null;
  }
});

test("Successful continuation preserves verification and audit records", async () => {
  const snapshot = async () => {
    const result = await adminQuery(`
      SELECT
        v.id,
        v.status,
        v.provider_status,
        v.provider_session_id,
        v.provider_attempt_id,
        v.provider_creation_state,
        v.updated_at,
        v.xmin::text AS row_version,
        (
          SELECT COUNT(*)::int
          FROM public.tutor_verification_events e
          WHERE e.verification_id = v.id
        ) AS audit_events
      FROM public.tutor_verifications v
      WHERE v.tutor_user_id = 9001
        AND v.verification_type = 'identity'
        AND v.provider = 'didit'
        AND v.environment = 'test'
        AND v.provider_creation_state = 'associated'
    `);

    assert.equal(result.rowCount, 1);

    return result.rows[0];
  };

  const before = await snapshot();

  const previousCreationCalls = providerCreationCalls;
  const previousContinuationCalls = providerContinuationCalls;

  const result =
    await startDiditVerification("9001", database);

  assert.equal(result.created, false);
  assert.equal(result.verificationUrl, continuationUrl);

  assert.deepEqual(await snapshot(), before);

  assert.equal(
    providerCreationCalls,
    previousCreationCalls
  );

  assert.equal(
    providerContinuationCalls,
    previousContinuationCalls + 1
  );
});

test("Suspension during provider retrieval prevents continuation", async () => {
  const previousCreationCalls = providerCreationCalls;
  const previousContinuationCalls = providerContinuationCalls;

  continuationHook = async () => {
    const changed = await adminQuery(`
      UPDATE public.users
      SET account_status = 'suspended'
      WHERE id = 9001
        AND role = 'tutor'
        AND account_status = 'active'
    `);

    assert.equal(changed.rowCount, 1);
  };

  try {
    await assert.rejects(
      () => startDiditVerification("9001", database),
      { statusCode: 403 }
    );

    const stored = await adminQuery(`
      SELECT provider_creation_state, provider_session_id
      FROM public.tutor_verifications
      WHERE tutor_user_id = 9001
        AND environment = 'test'
        AND verification_type = 'identity'
    `);

    assert.equal(stored.rowCount, 1);
    assert.equal(
      stored.rows[0].provider_creation_state,
      "associated"
    );

    assert.ok(stored.rows[0].provider_session_id);

    assert.equal(
      providerCreationCalls,
      previousCreationCalls
    );

    assert.equal(
      providerContinuationCalls,
      previousContinuationCalls + 1
    );
  } finally {
    continuationHook = null;

    await adminQuery(`
      UPDATE public.users
      SET account_status = 'active'
      WHERE id = 9001
        AND role = 'tutor'
    `);
  }
});

test("Verification status change during retrieval prevents continuation", async () => {
  const previousCreationCalls = providerCreationCalls;
  const previousContinuationCalls = providerContinuationCalls;

  const original = await adminQuery(`
    SELECT id, status, provider_status, reviewed_at
    FROM public.tutor_verifications
    WHERE tutor_user_id = 9001
      AND verification_type = 'identity'
      AND provider = 'didit'
      AND environment = 'test'
      AND status = 'pending'
      AND provider_creation_state = 'associated'
  `);

  assert.equal(original.rowCount, 1);

  const snapshot = original.rows[0];

  assert.equal(snapshot.reviewed_at, null);

  let transitionApplied = false;

  continuationHook = async () => {
    const changed = await adminQuery(`
      UPDATE public.tutor_verifications
      SET status = 'under_review',
          provider_status = 'In Review',
          reviewed_at = clock_timestamp(),
          updated_at = clock_timestamp()
      WHERE tutor_user_id = 9001
        AND verification_type = 'identity'
        AND provider = 'didit'
        AND environment = 'test'
        AND status = 'pending'
        AND provider_creation_state = 'associated'
      RETURNING id, status, provider_status, reviewed_at
    `);

    assert.equal(changed.rowCount, 1);
    assert.equal(changed.rows[0].id, snapshot.id);
    assert.equal(changed.rows[0].status, "under_review");
    assert.equal(changed.rows[0].provider_status, "In Review");
    assert.ok(changed.rows[0].reviewed_at);

    transitionApplied = true;
  };

  try {
    await assert.rejects(
      () => startDiditVerification("9001", database),
      {
        statusCode: 409,
        code: "VERIFICATION_CONTINUATION_CHANGED",
      }
    );

    assert.equal(transitionApplied, true);

    const stored = await adminQuery(`
      SELECT
        id,
        status,
        provider_status,
        reviewed_at,
        provider_creation_state
      FROM public.tutor_verifications
      WHERE tutor_user_id = 9001
        AND verification_type = 'identity'
        AND provider = 'didit'
        AND environment = 'test'
    `);

    assert.equal(stored.rowCount, 1);
    assert.equal(stored.rows[0].id, snapshot.id);
    assert.equal(stored.rows[0].status, "under_review");
    assert.equal(stored.rows[0].provider_status, "In Review");
    assert.ok(stored.rows[0].reviewed_at);

    assert.equal(
      stored.rows[0].provider_creation_state,
      "associated"
    );

    assert.equal(
      providerCreationCalls,
      previousCreationCalls
    );

    assert.equal(
      providerContinuationCalls,
      previousContinuationCalls + 1
    );
  } finally {
    continuationHook = null;

    await adminQuery(`
      UPDATE public.tutor_verifications
      SET status = 'pending',
          reviewed_at = NULL,
          provider_status = $1,
          updated_at = clock_timestamp()
      WHERE tutor_user_id = 9001
        AND verification_type = 'identity'
        AND provider = 'didit'
        AND environment = 'test'
        AND status = 'under_review'
        AND provider_creation_state = 'associated'
    `, [snapshot.provider_status]);
  }
});

test("Concurrent orchestration creates one external session", async () => {
  providerCalls = 0;
  providerCreationCalls = 0;
  providerContinuationCalls = 0;

  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      startDiditVerification("9002", database)
    )
  );

  const created = results.filter(result =>
    result.status === "fulfilled" &&
    result.value.created === true
  );

  assert.equal(created.length, 1);
  assert.equal(providerCreationCalls, 1);

  assert.equal(
    providerCalls,
    providerCreationCalls + providerContinuationCalls
  );

  for (const result of results) {
    if (result.status === "rejected") {
      assert.equal(result.reason.statusCode, 409);
    }
  }
});

test("Network failure preserves an uncertain reservation", async () => {
  await resetOrchestrationFixtures();

  providerCalls = 0;
  providerFailure = true;

  await assert.rejects(
    () => startDiditVerification("9001", database),
    {
      statusCode: 503,
      code: "VERIFICATION_RECONCILIATION_REQUIRED",
    }
  );

  const result = await adminQuery(`
    SELECT provider_creation_state, provider_session_id
    FROM public.tutor_verifications
    WHERE tutor_user_id = 9001
  `);

  assert.equal(result.rowCount, 1);
  assert.equal(
    result.rows[0].provider_creation_state,
    "uncertain"
  );
  assert.equal(result.rows[0].provider_session_id, null);
  assert.equal(providerCalls, 1);
});

test("Uncertain attempts do not retry the provider", async () => {
  providerFailure = false;
  const previousCalls = providerCalls;

  const result =
    await startDiditVerification("9001", database);

  assert.equal(result.created, false);
  assert.equal(
    result.verification.creationState,
    "uncertain"
  );
  assert.equal(result.verificationUrl, null);
  assert.equal(providerCalls, previousCalls);
});

test("Unauthorized accounts cannot contact Didit", async () => {
  const previousCalls = providerCalls;

  await assert.rejects(
    () => startDiditVerification("9003", database),
    { statusCode: 403 }
  );

  await assert.rejects(
    () => startDiditVerification("9004", database),
    { statusCode: 403 }
  );

  assert.equal(providerCalls, previousCalls);
});

test("Interrupted requesting attempts cannot create duplicates", async () => {
  const { verification } =
    await reserveDiditVerification("9002", database);

  const claim = await claimDiditReservation(
    "9002", verification.id, database
  );

  assert.equal(claim.claimed, true);

  const previousCalls = providerCalls;

  const result =
    await startDiditVerification("9002", database);

  assert.equal(result.created, false);
  assert.equal(
    result.verification.creationState,
    "requesting"
  );
  assert.equal(providerCalls, previousCalls);
});

test("Disable simulated provider after testing", () => {
  process.env.DIDIT_ENABLED = "false";

  global.fetch = async () => {
    throw new Error("External API requests prohibited.");
  };

  assert.equal(process.env.DIDIT_ENABLED, "false");
});

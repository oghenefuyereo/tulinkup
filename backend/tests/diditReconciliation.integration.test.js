"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { randomUUID } = require("node:crypto");
const path = require("node:path");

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

// Prevent loading the production database connection.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: database,
};

Object.assign(process.env, {
  DIDIT_ENABLED: "true",
  DIDIT_ENVIRONMENT: "test",
  DIDIT_API_KEY: "sk_test_synthetic_only",
  DIDIT_WEBHOOK_SECRET: "synthetic-secret",
  DIDIT_CALLBACK_URL: "https://example.invalid/webhook",
  DIDIT_APPLICATION_ID: randomUUID(),
  DIDIT_WORKFLOW_ID: randomUUID(),
});

const {
  reconcileDiditEvent,
} = require("../src/services/diditReconciliationService");

const {
  listTutorVerifications,
} = require("../src/services/tutorVerificationService");

let prepared = false;
let apiCalls = 0;
let event;
let verificationId;
let providerStatus = "Approved";

async function adminQuery(sql, values = []) {
  const client = await admin.connect();

  try {
    await client.query("RESET ROLE");
    return await client.query(sql, values);
  } finally {
    client.release();
  }
}

function newEvent(overrides = {}) {
  return {
    ...event,
    eventId: randomUUID(),
    ...overrides,
  };
}

function mockDecision(status = providerStatus) {
  return new Response(JSON.stringify({
    session_id: event.sessionId,
    workflow_id: event.workflowId,
    vendor_data: event.tutorUserId,
    metadata: {
      attempt_id: event.attemptId,
    },
    status,
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

// All provider requests are intercepted locally.
function installMock() {
  global.fetch = async (url, options) => {
    apiCalls++;

    assert.equal(options.method, "GET");

    assert.equal(
      url,
      `https://verification.didit.me/v3/session/${event.sessionId}/decision/`
    );

    return mockDecision();
  };
}

async function snapshot() {
  const result = await adminQuery(`
    SELECT
      status,
      provider_status,
      verified_at,
      expires_at,
      (
        SELECT COUNT(*)::int
        FROM public.tutor_verification_provider_events
        WHERE verification_id = $1
      ) AS provider_events,
      (
        SELECT COUNT(*)::int
        FROM public.tutor_verification_events
        WHERE verification_id = $1
      ) AS audit_events
    FROM public.tutor_verifications
    WHERE id = $1
  `, [verificationId]);

  return result.rows[0];
}

before(async () => {
  const result = await adminQuery(`
    SELECT
      current_database() AS database,
      (SELECT COUNT(*) FROM public.users)::int AS users,
      (SELECT COUNT(*) FROM public.tutor_verifications)::int
        AS verifications,
      (SELECT COUNT(*) FROM public.tutor_verification_events)::int
        AS events,
      (SELECT COUNT(*) FROM public.tutor_verification_provider_events)::int
        AS provider_events,
      (SELECT COUNT(*) FROM public.tutor_verification_documents)::int
        AS documents
  `);

  assert.deepEqual(result.rows[0], {
    database: "tulinkup_didit_test",
    users: 0,
    verifications: 0,
    events: 0,
    provider_events: 0,
    documents: 0,
  });

  prepared = true;

  await adminQuery(`
    INSERT INTO public.users (
      id, full_name, email, password_hash,
      role, account_status
    )
    VALUES
      (9001, 'Synthetic Tutor', 'r1@example.invalid',
       'synthetic', 'tutor', 'active'),
      (9002, 'Other Tutor', 'r2@example.invalid',
       'synthetic', 'tutor', 'active'),
      (9003, 'Suspended Tutor', 'r3@example.invalid',
       'synthetic', 'tutor', 'suspended')
  `);

  event = {
    eventId: randomUUID(),
    sessionId: randomUUID(),
    applicationId: process.env.DIDIT_APPLICATION_ID,
    workflowId: process.env.DIDIT_WORKFLOW_ID,
    workflowVersion: 1,
    eventType: "status.updated",
    providerStatus: "Approved",
    tutorUserId: "9001",
    attemptId: randomUUID(),
    providerCreatedAt: new Date().toISOString(),
  };

  const inserted = await adminQuery(`
    INSERT INTO public.tutor_verifications (
      tutor_user_id,
      verification_type,
      provider,
      environment,
      status,
      provider_attempt_id,
      provider_creation_state,
      provider_session_id,
      provider_status
    )
    VALUES (
      9001, 'identity', 'didit', 'test',
      'pending', $1, 'associated', $2, 'Not Started'
    )
    RETURNING id
  `, [event.attemptId, event.sessionId]);

  verificationId = inserted.rows[0].id;

  installMock();
});

after(async () => {
  global.fetch = async () => {
    throw new Error("External requests prohibited.");
  };

  try {
    if (prepared) {
      await adminQuery(`
        DELETE FROM public.tutor_verification_events
        WHERE verification_id IN (
          SELECT id FROM public.tutor_verifications
          WHERE tutor_user_id BETWEEN 9001 AND 9003
        )
      `);

      await adminQuery(`
        DELETE FROM public.tutor_verification_provider_events
        WHERE verification_id IN (
          SELECT id FROM public.tutor_verifications
          WHERE tutor_user_id BETWEEN 9001 AND 9003
        )
      `);

      await adminQuery(`
        DELETE FROM public.tutor_verifications
        WHERE tutor_user_id BETWEEN 9001 AND 9003
      `);

      await adminQuery(`
        DELETE FROM public.users
        WHERE id BETWEEN 9001 AND 9003
      `);

      const result = await adminQuery(`
        SELECT
          (SELECT COUNT(*) FROM public.users)::int AS users,
          (SELECT COUNT(*) FROM public.tutor_verifications)::int
            AS verifications,
          (SELECT COUNT(*) FROM public.tutor_verification_events)::int
            AS events,
          (SELECT COUNT(*) FROM public.tutor_verification_provider_events)::int
            AS provider_events
      `);

      assert.deepEqual(result.rows[0], {
        users: 0,
        verifications: 0,
        events: 0,
        provider_events: 0,
      });

      console.log("PASS: Synthetic records removed.");
    }
  } finally {
    await admin.end();
  }
});

test("Authoritative approval updates verification atomically", async () => {
  const result = await reconcileDiditEvent(event, database);

  assert.equal(result.status, "verified");
  assert.equal(result.changed, true);
  assert.equal(result.duplicate, false);
  assert.equal(result.environment, "test");

  const state = await snapshot();

  assert.equal(state.status, "verified");
  assert.equal(state.provider_status, "Approved");
  assert.ok(state.verified_at);
  assert.ok(state.expires_at > state.verified_at);
  assert.equal(state.provider_events, 1);
  assert.equal(state.audit_events, 1);
});

test("Duplicate event does not contact provider again", async () => {
  const previousCalls = apiCalls;
  const previous = await snapshot();

  const result = await reconcileDiditEvent(event, database);

  assert.equal(result.duplicate, true);
  assert.equal(result.changed, false);
  assert.equal(apiCalls, previousCalls);
  assert.deepEqual(await snapshot(), previous);
});

test("Rejects an incorrect application", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ applicationId: randomUUID() }),
      database
    ),
    { statusCode: 403 }
  );
});

test("Rejects an incorrect workflow", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ workflowId: randomUUID() }),
      database
    ),
    { statusCode: 403 }
  );
});

test("Rejects an incorrect tutor", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ tutorUserId: "9002" }),
      database
    ),
    { statusCode: 404 }
  );
});

test("Rejects suspended tutor reconciliation", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ tutorUserId: "9003" }),
      database
    ),
    { statusCode: 403 }
  );
});

test("Rejects an incorrect reservation", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ attemptId: randomUUID() }),
      database
    ),
    { statusCode: 404 }
  );
});

test("Rejects an incorrect session", async () => {
  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent({ sessionId: randomUUID() }),
      database
    ),
    { statusCode: 409 }
  );
});

test("Provider failure leaves database unchanged", async () => {
  const previous = await snapshot();

  global.fetch = async () => {
    throw new Error("Synthetic network failure");
  };

  try {
    await assert.rejects(
      () => reconcileDiditEvent(newEvent(), database),
      { code: "DECISION_RETRIEVAL_FAILED" }
    );

    assert.deepEqual(await snapshot(), previous);
  } finally {
    installMock();
  }
});

test("Repeated approval does not extend validity", async () => {
  const previous = await snapshot();

  const result = await reconcileDiditEvent(
    newEvent(),
    database
  );

  const current = await snapshot();

  assert.equal(result.changed, false);
  assert.deepEqual(current.verified_at, previous.verified_at);
  assert.deepEqual(current.expires_at, previous.expires_at);
  assert.equal(current.audit_events, previous.audit_events);

  assert.equal(
    current.provider_events,
    previous.provider_events + 1
  );
});

test("Sandbox approval does not grant currently_verified", async () => {
  const records = await listTutorVerifications(
    "9001",
    database
  );

  assert.equal(records.length, 1);
  assert.equal(records[0].status, "verified");
  assert.equal(records[0].environment, "test");
  assert.equal(records[0].currently_verified, false);
});

test("Concurrent stale decision cannot overwrite a newer update", async () => {
  let signalStarted;
  let releaseResponse;

  const started = new Promise(resolve => {
    signalStarted = resolve;
  });

  const waiting = new Promise(resolve => {
    releaseResponse = resolve;
  });

  let requests = 0;

  global.fetch = async () => {
    requests++;

    if (requests === 1) {
      signalStarted();
      await waiting;
      return mockDecision("Approved");
    }

    return mockDecision("Declined");
  };

  const older = reconcileDiditEvent(
    newEvent(),
    database
  );

  // Attach rejection handling immediately.
  const outcome = older.then(
    value => ({ value }),
    error => ({ error })
  );

  try {
    await Promise.race([
      started,
      outcome.then(() => {
        throw new Error("First request ended unexpectedly.");
      }),
    ]);

    const newer = await reconcileDiditEvent(
      newEvent(),
      database
    );

    assert.equal(newer.status, "revoked");
  } finally {
    releaseResponse();
    installMock();
    await outcome;
  }

  const result = await outcome;

  assert.equal(
    result.error?.code,
    "VERIFICATION_RECONCILIATION_RETRY"
  );

  assert.equal((await snapshot()).status, "revoked");
});

test("Terminal verification cannot be automatically restored", async () => {
  providerStatus = "Approved";

  const result = await reconcileDiditEvent(
    newEvent(),
    database
  );

  assert.equal(result.status, "revoked");
  assert.equal(result.changed, false);
  assert.equal((await snapshot()).status, "revoked");
});

test("Invalid audit insertion rolls back provider event and status", async () => {
  // Restore the synthetic record to pending for this test.
  await adminQuery(`
    UPDATE public.tutor_verifications
    SET status = 'pending',
        provider_status = 'Not Started',
        reviewed_at = NULL,
        reviewed_by = NULL,
        verified_at = NULL,
        expires_at = NULL
    WHERE id = $1
  `, [verificationId]);

  const previous = await snapshot();

  const failingDatabase = {
    async connect() {
      const client = await database.connect();

      return {
        async query(sql, values) {
          if (
            typeof sql === "string" &&
            sql.includes(
              "INSERT INTO public.tutor_verification_events"
            )
          ) {
            const invalid = [...values];
            invalid[1] = "invalid_audit_event";

            return client.query(sql, invalid);
          }

          return client.query(sql, values);
        },

        release(error) {
          client.release(error);
        },
      };
    },
  };

  await assert.rejects(
    () => reconcileDiditEvent(
      newEvent(),
      failingDatabase
    ),
    { code: "23514" }
  );

  assert.deepEqual(await snapshot(), previous);
});

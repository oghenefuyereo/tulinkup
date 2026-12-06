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

const {
  enqueueDiditEvent,
  claimDiditEvent,
} = require("../src/services/diditWebhookQueueService");

const {
  runDiditWorkerCycle,
  createDiditWebhookWorker,
} = require("../src/workers/diditWebhookWorker");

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
      (SELECT COUNT(*) FROM public.didit_webhook_queue)::int
        AS queue,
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
    queue: 0,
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


async function getQueueRow(queueId) {
  const result = await adminQuery(
    `SELECT *
     FROM public.didit_webhook_queue
     WHERE id = $1`,
    [queueId]
  );

  return result.rows[0];
}

async function runCycle() {
  return runDiditWorkerCycle({ database });
}

async function waitForCompletion(queueId) {
  const deadline = Date.now() + 10000;

  while (Date.now() < deadline) {
    const row = await getQueueRow(queueId);

    if (row.status === "completed") {
      return row;
    }

    await new Promise(resolve => setTimeout(resolve, 100));
  }

  throw new Error("Worker completion deadline exceeded.");
}

after(async () => {
  global.fetch = async () => {
    throw new Error("External requests prohibited.");
  };

  try {
    if (prepared) {
      await adminQuery(`
        DELETE FROM public.didit_webhook_queue
        WHERE tutor_user_id BETWEEN 9001 AND 9003
      `);

      await adminQuery(`
        DELETE FROM public.tutor_verification_events
        WHERE verification_id = $1
      `, [verificationId]);

      await adminQuery(`
        DELETE FROM public.tutor_verification_provider_events
        WHERE verification_id = $1
      `, [verificationId]);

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
          (SELECT COUNT(*) FROM public.didit_webhook_queue)::int
            AS queue,
          (SELECT COUNT(*) FROM public.tutor_verifications)::int
            AS verifications,
          (SELECT COUNT(*) FROM public.tutor_verification_events)::int
            AS events,
          (SELECT COUNT(*) FROM public.tutor_verification_provider_events)::int
            AS provider_events
      `);

      assert.deepEqual(result.rows[0], {
        users: 0,
        queue: 0,
        verifications: 0,
        events: 0,
        provider_events: 0,
      });
    }
  } finally {
    await admin.end();
  }
});

test("Processes approval through the complete pipeline", async () => {
  const queued = await enqueueDiditEvent(event);
  const result = await runCycle();

  assert.equal(result.claimed, 1);
  assert.equal(result.completed, 1);

  const row = await getQueueRow(queued.queueId);

  assert.equal(row.status, "completed");
  assert.equal(row.attempt_count, 1);

  const state = await snapshot();

  assert.equal(state.status, "verified");
  assert.equal(state.provider_status, "Approved");
  assert.equal(state.provider_events, 1);
  assert.equal(state.audit_events, 1);
  assert.ok(state.verified_at);
  assert.ok(state.expires_at);
});

test("Does not process a completed duplicate event", async () => {
  const previousCalls = apiCalls;

  const duplicate = await enqueueDiditEvent(event);

  assert.equal(duplicate.duplicate, true);
  assert.equal((await runCycle()).claimed, 0);
  assert.equal(apiCalls, previousCalls);
  assert.equal((await snapshot()).audit_events, 1);
});

test("Schedules retry when provider is unavailable", async () => {
  const queued = await enqueueDiditEvent(newEvent());

  global.fetch = async () => {
    throw new Error("Synthetic provider failure.");
  };

  try {
    const result = await runCycle();

    assert.equal(result.retried, 1);

    const row = await getQueueRow(queued.queueId);

    assert.equal(row.status, "pending");
    assert.equal(row.last_error_code, "provider_unavailable");
    assert.equal(row.attempt_count, 1);

    assert.equal((await snapshot()).provider_events, 1);
  } finally {
    installMock();
  }

  // Accelerate the scheduled retry in the isolated database.
  await adminQuery(`
    UPDATE public.didit_webhook_queue
    SET available_at = NOW() - INTERVAL '1 second'
    WHERE id = $1
  `, [queued.queueId]);

  assert.equal((await runCycle()).completed, 1);

  const row = await getQueueRow(queued.queueId);

  assert.equal(row.status, "completed");
  assert.equal(row.attempt_count, 2);
  assert.equal((await snapshot()).provider_events, 2);
  assert.equal((await snapshot()).audit_events, 1);
});

test("Recovers interrupted processing after lease expiration", async () => {
  const queued = await enqueueDiditEvent(newEvent());
  const abandoned = await claimDiditEvent();

  assert.equal(abandoned.queueId, queued.queueId);

  await adminQuery(`
    UPDATE public.didit_webhook_queue
    SET lease_expires_at = NOW() - INTERVAL '1 second'
    WHERE id = $1
  `, [queued.queueId]);

  const result = await runCycle();

  assert.equal(result.recovered, 1);
  assert.equal(result.completed, 1);

  const row = await getQueueRow(queued.queueId);

  assert.equal(row.status, "completed");
  assert.equal(row.attempt_count, 2);
});

test("Processes pending work after worker restart", async () => {
  const first = createDiditWebhookWorker({ database });

  first.start();
  await first.stop();

  const queued = await enqueueDiditEvent(newEvent());
  const second = createDiditWebhookWorker({ database });

  try {
    assert.equal(second.start(), true);

    const row = await waitForCompletion(queued.queueId);

    assert.equal(row.status, "completed");
  } finally {
    await second.stop();
  }

  assert.equal(second.isRunning(), false);
});

test("Does not expose sandbox approval as current verification", async () => {
  const result = await listTutorVerifications("9001", database);

  const serialized = JSON.stringify(result);

  assert.equal(
    /"(currently_verified|currentlyVerified)":true/.test(serialized),
    false
  );
});

test("Removes verification after authoritative provider decline", async () => {
  providerStatus = "Declined";

  const queued = await enqueueDiditEvent(
    newEvent({ providerStatus: "Declined" })
  );

  assert.equal((await runCycle()).completed, 1);

  const row = await getQueueRow(queued.queueId);
  const state = await snapshot();

  assert.equal(row.status, "completed");
  assert.equal(state.status, "revoked");
  assert.equal(state.provider_status, "Declined");
  assert.equal(state.audit_events, 2);
});

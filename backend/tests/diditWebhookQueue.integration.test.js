"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Pool } = require("pg");

// Connect exclusively to the isolated local test database.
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

// Prevent the service from loading the Supabase connection.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: database,
};

const config = {
  enabled: true,
  environment: "test",
  applicationId: randomUUID(),
  workflowId: randomUUID(),
};

let enabled = true;
let fixtureReady = false;

const configPath = require.resolve("../src/config/didit");

require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: {
    requireDiditEnabled() {
      if (!enabled) {
        throw Object.assign(
          new Error("Disabled"),
          { statusCode: 503 }
        );
      }

      return config;
    },
  },
};

// Prohibit external provider requests.
global.fetch = async () => {
  throw new Error("External requests prohibited.");
};

const {
  MAX_ATTEMPTS,
  LEASE_SECONDS,
  getRetryDelaySeconds,
  enqueueDiditEvent,
  claimDiditEvent,
  completeDiditEvent,
  failDiditEvent,
  recoverExpiredDiditLeases,
} = require("../src/services/diditWebhookQueueService");

async function adminQuery(sql, params = []) {
  const client = await admin.connect();

  try {
    await client.query("RESET ROLE");
    return await client.query(sql, params);
  } finally {
    client.release();
  }
}

function createEvent(overrides = {}) {
  return {
    eventId: randomUUID(),
    sessionId: randomUUID(),
    applicationId: config.applicationId,
    workflowId: config.workflowId,
    workflowVersion: 1,
    tutorUserId: "9001",
    attemptId: randomUUID(),
    eventType: "status.updated",
    providerStatus: "Approved",
    providerCreatedAt: new Date().toISOString(),
    ...overrides,
  };
}

async function getRow(queueId) {
  const result = await adminQuery(
    `SELECT *
     FROM public.didit_webhook_queue
     WHERE id = $1`,
    [queueId]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

async function clearQueue() {
  await adminQuery(
    `DELETE FROM public.didit_webhook_queue
     WHERE tutor_user_id = 9001
       AND environment = 'test'`
  );
}

before(async () => {
  const result = await adminQuery(
    `SELECT
       current_database() AS database,
       (SELECT COUNT(*) FROM public.users) AS users,
       (
         SELECT COUNT(*)
         FROM public.didit_webhook_queue
       ) AS events`
  );

  assert.equal(
    result.rows[0].database,
    "tulinkup_didit_test"
  );

  assert.equal(Number(result.rows[0].users), 0);
  assert.equal(Number(result.rows[0].events), 0);

  await adminQuery(
    `INSERT INTO public.users (
       id,
       full_name,
       email,
       password_hash,
       role,
       account_status
     )
     VALUES (
       9001,
       'Synthetic Queue Tutor',
       'queue-service@example.invalid',
       'synthetic-hash',
       'tutor',
       'active'
     )`
  );

  fixtureReady = true;
});

after(async () => {
  try {
    if (fixtureReady) {
      await clearQueue();

      await adminQuery(
        "DELETE FROM public.users WHERE id = 9001"
      );

      const result = await adminQuery(
        `SELECT
           (SELECT COUNT(*) FROM public.users) AS users,
           (
             SELECT COUNT(*)
             FROM public.didit_webhook_queue
           ) AS events`
      );

      assert.equal(Number(result.rows[0].users), 0);
      assert.equal(Number(result.rows[0].events), 0);

      console.log(
        "PASS: All synthetic queue records removed."
      );
    }
  } finally {
    await admin.end();
  }
});

test("Uses the expected queue configuration", () => {
  assert.equal(MAX_ATTEMPTS, 10);
  assert.equal(LEASE_SECONDS, 120);
});

test("Calculates bounded exponential retry delays", () => {
  assert.deepEqual(
    Array.from(
      { length: 10 },
      (_, i) => getRetryDelaySeconds(i + 1)
    ),
    [15, 30, 60, 120, 240, 480, 960, 1920, 3600, 3600]
  );
});

test("Rejects invalid retry attempt counts", () => {
  for (const value of [0, -1, 11, 1.5, "1"]) {
    assert.throws(
      () => getRetryDelaySeconds(value)
    );
  }
});

test("Rejects queue insertion while disabled", async () => {
  enabled = false;

  try {
    await assert.rejects(
      enqueueDiditEvent(createEvent()),
      { statusCode: 503 }
    );
  } finally {
    enabled = true;
  }
});

test("Rejects incorrect application ownership", async () => {
  await assert.rejects(
    enqueueDiditEvent(
      createEvent({ applicationId: randomUUID() })
    ),
    { statusCode: 403 }
  );
});

test("Rejects incorrect workflow ownership", async () => {
  await assert.rejects(
    enqueueDiditEvent(
      createEvent({ workflowId: randomUUID() })
    ),
    { statusCode: 403 }
  );
});

test("Persists authenticated event metadata", async () => {
  await clearQueue();

  const event = createEvent();
  const result = await enqueueDiditEvent(event);
  const row = await getRow(result.queueId);

  assert.equal(result.duplicate, false);
  assert.equal(row.status, "pending");
  assert.equal(row.attempt_count, 0);
  assert.equal(row.environment, "test");
  assert.equal(row.provider_event_id, event.eventId);
  assert.equal(row.session_id, event.sessionId);
  assert.equal(row.attempt_id, event.attemptId);
});

test("Deduplicates identical provider events", async () => {
  const event = createEvent();

  const first = await enqueueDiditEvent(event);
  const second = await enqueueDiditEvent(event);

  assert.equal(second.duplicate, true);
  assert.equal(first.queueId, second.queueId);
});

test("Rejects conflicting duplicate event metadata", async () => {
  const event = createEvent();

  await enqueueDiditEvent(event);

  await assert.rejects(
    enqueueDiditEvent({
      ...event,
      sessionId: randomUUID(),
    }),
    { statusCode: 409 }
  );
});

test("Deduplicates concurrent event insertion", async () => {
  const event = createEvent();

  const results = await Promise.all(
    Array.from(
      { length: 5 },
      () => enqueueDiditEvent(event)
    )
  );

  assert.equal(
    results.filter(item => !item.duplicate).length,
    1
  );

  assert.equal(
    new Set(results.map(item => item.queueId)).size,
    1
  );
});

test("Claims pending work with a valid lease", async () => {
  await clearQueue();

  const event = createEvent();
  const queued = await enqueueDiditEvent(event);
  const claim = await claimDiditEvent();

  assert.equal(claim.queueId, queued.queueId);
  assert.equal(claim.attemptCount, 1);
  assert.equal(claim.event.eventId, event.eventId);

  const row = await getRow(claim.queueId);

  assert.equal(row.status, "processing");
  assert.equal(row.lease_token, claim.leaseToken);

  assert.ok(
    new Date(claim.leaseExpiresAt).getTime() >
    Date.now()
  );
});

test("Prevents concurrent workers claiming the same event", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const results = await Promise.all(
    Array.from(
      { length: 5 },
      () => claimDiditEvent()
    )
  );

  assert.equal(results.filter(Boolean).length, 1);
});

test("Allows workers to claim separate events", async () => {
  await clearQueue();

  for (let i = 0; i < 3; i++) {
    await enqueueDiditEvent(createEvent());
  }

  const claims = await Promise.all([
    claimDiditEvent(),
    claimDiditEvent(),
    claimDiditEvent(),
  ]);

  assert.equal(claims.filter(Boolean).length, 3);

  assert.equal(
    new Set(claims.map(item => item.queueId)).size,
    3
  );
});

test("Returns null when no pending work exists", async () => {
  await clearQueue();

  assert.equal(await claimDiditEvent(), null);
});

test("Completes work with the correct lease", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  assert.equal(await completeDiditEvent(claim), true);

  const row = await getRow(claim.queueId);

  assert.equal(row.status, "completed");
  assert.equal(row.lease_token, null);
  assert.equal(row.lease_expires_at, null);
  assert.ok(row.completed_at);
});

test("Rejects completion with an incorrect lease", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  assert.equal(
    await completeDiditEvent({
      ...claim,
      leaseToken: randomUUID(),
    }),
    false
  );

  assert.equal(
    (await getRow(claim.queueId)).status,
    "processing"
  );
});

test("Schedules retry after provider failure", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  assert.equal(
    await failDiditEvent(
      claim,
      "provider_unavailable"
    ),
    "pending"
  );

  const row = await getRow(claim.queueId);

  assert.equal(row.status, "pending");
  assert.equal(row.attempt_count, 1);
  assert.equal(row.lease_token, null);
  assert.equal(
    row.last_error_code,
    "provider_unavailable"
  );

  const delay =
    new Date(row.available_at).getTime() -
    new Date(row.updated_at).getTime();

  assert.ok(delay >= 14900 && delay <= 15100);

  assert.equal(await claimDiditEvent(), null);
});

test("Sanitizes unrecognized failure codes", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  await failDiditEvent(
    claim,
    "SYNTHETIC-PRIVATE-PROVIDER-ERROR"
  );

  const row = await getRow(claim.queueId);

  assert.equal(
    row.last_error_code,
    "processing_failed"
  );
});

test("Rejects failure updates with an incorrect lease", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  assert.equal(
    await failDiditEvent(
      {
        ...claim,
        leaseToken: randomUUID(),
      },
      "provider_unavailable"
    ),
    null
  );
});

test("Retains exhausted events as failed", async () => {
  await clearQueue();

  const queued = await enqueueDiditEvent(createEvent());

  // Accelerate the test without waiting for real retries.
  await adminQuery(
    `UPDATE public.didit_webhook_queue
     SET attempt_count = 9
     WHERE id = $1`,
    [queued.queueId]
  );

  const claim = await claimDiditEvent();

  assert.equal(claim.attemptCount, 10);

  assert.equal(
    await failDiditEvent(
      claim,
      "provider_unavailable"
    ),
    "failed"
  );

  const row = await getRow(claim.queueId);

  assert.equal(row.status, "failed");
  assert.equal(row.attempt_count, 10);
  assert.equal(row.lease_token, null);
  assert.ok(row.completed_at);

  assert.equal(await claimDiditEvent(), null);
});

test("Recovers abandoned processing leases", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const oldClaim = await claimDiditEvent();

  await adminQuery(
    `UPDATE public.didit_webhook_queue
     SET lease_expires_at =
       NOW() - INTERVAL '1 second'
     WHERE id = $1`,
    [oldClaim.queueId]
  );

  assert.equal(
    await completeDiditEvent(oldClaim),
    false
  );

  assert.deepEqual(
    await recoverExpiredDiditLeases(),
    { recovered: 1, failed: 0 }
  );

  const newClaim = await claimDiditEvent();

  assert.equal(newClaim.queueId, oldClaim.queueId);
  assert.equal(newClaim.attemptCount, 2);

  assert.notEqual(
    newClaim.leaseToken,
    oldClaim.leaseToken
  );

  assert.equal(
    await completeDiditEvent(oldClaim),
    false
  );

  assert.equal(
    await failDiditEvent(
      oldClaim,
      "processing_failed"
    ),
    null
  );

  assert.equal(
    await completeDiditEvent(newClaim),
    true
  );
});

test("Fails expired leases after maximum attempts", async () => {
  await clearQueue();

  const queued = await enqueueDiditEvent(createEvent());

  await adminQuery(
    `UPDATE public.didit_webhook_queue
     SET attempt_count = 9
     WHERE id = $1`,
    [queued.queueId]
  );

  const claim = await claimDiditEvent();

  await adminQuery(
    `UPDATE public.didit_webhook_queue
     SET lease_expires_at =
       NOW() - INTERVAL '1 second'
     WHERE id = $1`,
    [claim.queueId]
  );

  assert.deepEqual(
    await recoverExpiredDiditLeases(),
    { recovered: 0, failed: 1 }
  );

  const row = await getRow(claim.queueId);

  assert.equal(row.status, "failed");
  assert.equal(row.last_error_code, "lease_expired");
  assert.ok(row.completed_at);
});

test("Does not recover active worker leases", async () => {
  await clearQueue();

  await enqueueDiditEvent(createEvent());

  const claim = await claimDiditEvent();

  assert.deepEqual(
    await recoverExpiredDiditLeases(),
    { recovered: 0, failed: 0 }
  );

  assert.equal(
    (await getRow(claim.queueId)).status,
    "processing"
  );
});

test("Does not requeue completed duplicate events", async () => {
  await clearQueue();

  const event = createEvent();

  await enqueueDiditEvent(event);

  const claim = await claimDiditEvent();

  await completeDiditEvent(claim);

  const duplicate = await enqueueDiditEvent(event);

  assert.equal(duplicate.duplicate, true);

  assert.equal(
    (await getRow(duplicate.queueId)).status,
    "completed"
  );

  assert.equal(await claimDiditEvent(), null);
});

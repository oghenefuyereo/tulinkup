"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");

// Enable the feature only within this test process.
process.env.STRIPE_IDENTITY_ENABLED = "true";

// Use synthetic credentials to prevent real Stripe requests.
process.env.STRIPE_SECRET_KEY = "sk_test_synthetic";
process.env.STRIPE_IDENTITY_FLOW_ID = "vf_synthetic";
process.env.STRIPE_IDENTITY_WEBHOOK_SECRET = "whsec_synthetic";

// Connect exclusively to the isolated local database.
const pool = new Pool({
  host: path.join(
    os.homedir(),
    "Developer",
    "tulinkup-messaging-test"
  ),
  port: 55439,
  user: "messaging_test_admin",
  database: "tulinkup_verification_test",
  ssl: false,
  max: 8,
  connectionTimeoutMillis: 5000,
  options: "-c role=tulinkup_backend",
});

// Replace the production database module before loading services.
const dbModule = require.resolve("../src/config/db");

require.cache[dbModule] = {
  id: dbModule,
  filename: dbModule,
  loaded: true,
  exports: pool,
};

const {
  reserveStripeIdentityVerification,
  associateStripeIdentitySession,
  listTutorVerifications,
  getTutorVerification,
} = require("../src/services/tutorVerificationService");

let first;
let second;
let concurrent;

// Generate synthetic provider responses.
function makeSession(overrides = {}) {
  return {
    sessionId: "vs_syntheticTutorOne",
    provider: "stripe_identity",
    environment: "test",
    providerStatus: "requires_input",
    hostedUrl: null,
    ...overrides,
  };
}

// Verify database isolation before executing tests.
test.before(async () => {
  const result = await pool.query(`
    SELECT
      current_database() AS database_name,
      current_user AS role_name,
      inet_server_addr() IS NULL AS local_socket,
      current_setting('listen_addresses') = ''
        AS tcp_disabled
  `);

  const row = result.rows[0];

  assert.equal(
    row.database_name,
    "tulinkup_verification_test"
  );

  assert.equal(row.role_name, "tulinkup_backend");
  assert.equal(row.local_socket, true);
  assert.equal(row.tcp_disabled, true);

  const existing = await pool.query(`
    SELECT COUNT(*)::integer AS total
    FROM public.tutor_verifications
  `);

  assert.equal(
    existing.rows[0].total,
    0,
    "Integration tests require an empty verification database."
  );
});

test.after(async () => {
  await pool.end();
});

// Reservation and authorization tests.

test("active tutor can reserve identity verification", async () => {
  first = await reserveStripeIdentityVerification("1");

  assert.equal(String(first.tutor_user_id), "1");
  assert.equal(first.provider, "stripe_identity");
  assert.equal(first.environment, "test");
  assert.equal(first.status, "pending");
  assert.equal(first.reused, false);
  assert.equal(first.provider_session_id, null);
});

test("reservation creates exactly one submission audit event", async () => {
  const result = await pool.query(
    `SELECT event_type, actor_user_id, new_status
     FROM public.tutor_verification_events
     WHERE verification_id = $1`,
    [first.id]
  );

  assert.equal(result.rowCount, 1);
  assert.equal(result.rows[0].event_type, "submitted");
  assert.equal(String(result.rows[0].actor_user_id), "1");
  assert.equal(result.rows[0].new_status, "pending");
});

test("repeated reservation reuses the current record", async () => {
  const result =
    await reserveStripeIdentityVerification("1");

  assert.equal(String(result.id), String(first.id));
  assert.equal(result.reused, true);
});

for (const [id, description] of [
  ["3", "student"],
  ["4", "suspended tutor"],
  ["5", "administrator"],
  ["6", "removed tutor"],
  ["999", "unknown user"],
]) {
  test(`rejects reservation by ${description}`, async () => {
    await assert.rejects(
      reserveStripeIdentityVerification(id),
      error => [401, 403, 404].includes(error.statusCode)
    );
  });
}

test("invalid tutor identifier is rejected", async () => {
  await assert.rejects(
    reserveStripeIdentityVerification("invalid"),
    error => error.statusCode === 400
  );
});

test("another active tutor receives a separate record", async () => {
  second = await reserveStripeIdentityVerification("2");

  assert.notEqual(String(second.id), String(first.id));
  assert.equal(String(second.tutor_user_id), "2");
});

test("concurrent reservations produce one current record", async () => {
  const results = await Promise.all(
    Array.from(
      { length: 6 },
      () => reserveStripeIdentityVerification("7")
    )
  );

  concurrent = results[0];

  assert.equal(
    new Set(results.map(row => String(row.id))).size,
    1
  );

  assert.equal(
    results.filter(row => row.reused === false).length,
    1
  );
});

test("concurrent reservations create one audit event", async () => {
  const result = await pool.query(
    `SELECT COUNT(*)::integer AS total
     FROM public.tutor_verification_events
     WHERE verification_id = $1
       AND event_type = 'submitted'`,
    [concurrent.id]
  );

  assert.equal(result.rows[0].total, 1);
});

// Ownership tests.

test("tutor can list their own verification records", async () => {
  const records = await listTutorVerifications("1");

  assert.equal(records.length, 1);
  assert.equal(String(records[0].id), String(first.id));
});

test("tutor can retrieve their own verification", async () => {
  const result = await getTutorVerification("1", first.id);

  assert.ok(result);
});

test("tutor cannot retrieve another tutor's verification", async () => {
  await assert.rejects(
    getTutorVerification("2", first.id),
    error => error.statusCode === 404
  );
});

// Session association tests.

test("tutor can associate a trusted synthetic session", async () => {
  const result = await associateStripeIdentitySession(
    "1",
    first.id,
    makeSession()
  );

  assert.equal(
    result.provider_session_id,
    "vs_syntheticTutorOne"
  );

  assert.equal(result.provider_status, "requires_input");
  assert.equal(result.status, "pending");
  assert.equal(result.reused, false);
});

test("repeated session association is idempotent", async () => {
  const result = await associateStripeIdentitySession(
    "1",
    first.id,
    makeSession()
  );

  assert.equal(result.reused, true);
  assert.equal(result.status, "pending");
});

test("existing provider session cannot be replaced", async () => {
  await assert.rejects(
    associateStripeIdentitySession(
      "1",
      first.id,
      makeSession({
        sessionId: "vs_differentSession",
      })
    ),
    error => error.statusCode === 409
  );
});

test("another tutor cannot associate a session with the record", async () => {
  await assert.rejects(
    associateStripeIdentitySession(
      "2",
      first.id,
      makeSession()
    ),
    error => error.statusCode === 404
  );
});

test("one provider session cannot belong to two records", async () => {
  await assert.rejects(
    associateStripeIdentitySession(
      "2",
      second.id,
      makeSession()
    ),
    error => error.statusCode === 409
  );
});

test("live-mode session association is rejected", async () => {
  await assert.rejects(
    associateStripeIdentitySession(
      "2",
      second.id,
      makeSession({
        environment: "live",
      })
    ),
    error => error.statusCode === 502
  );
});

test("unsupported provider is rejected", async () => {
  await assert.rejects(
    associateStripeIdentitySession(
      "2",
      second.id,
      makeSession({
        provider: "unknown",
      })
    ),
    error => error.statusCode === 502
  );
});

test("provider success alone does not grant verified status", async () => {
  const result = await associateStripeIdentitySession(
    "2",
    second.id,
    makeSession({
      sessionId: "vs_syntheticTutorTwo",
      providerStatus: "verified",
    })
  );

  assert.equal(result.status, "pending");
  assert.equal(result.provider_status, "verified");
});

test("repeated association cannot overwrite stored provider status", async () => {
  const result = await associateStripeIdentitySession(
    "2",
    second.id,
    makeSession({
      sessionId: "vs_syntheticTutorTwo",
      providerStatus: "requires_input",
    })
  );

  assert.equal(result.reused, true);
  assert.equal(result.provider_status, "verified");
  assert.equal(result.status, "pending");
});

test("reservation reuses the associated provider session", async () => {
  const result =
    await reserveStripeIdentityVerification("1");

  assert.equal(result.reused, true);
  assert.equal(
    result.provider_session_id,
    "vs_syntheticTutorOne"
  );
});

test("disabled feature prevents new reservations", async () => {
  process.env.STRIPE_IDENTITY_ENABLED = "false";

  try {
    await assert.rejects(
      reserveStripeIdentityVerification("8"),
      error => error.statusCode === 503
    );
  } finally {
    process.env.STRIPE_IDENTITY_ENABLED = "true";
  }
});

test("only expected synthetic records and audit events exist", async () => {
  const result = await pool.query(`
    SELECT
      (SELECT COUNT(*)::integer
       FROM public.tutor_verifications) AS verifications,
      (SELECT COUNT(*)::integer
       FROM public.tutor_verification_events) AS audit_events,
      (SELECT COUNT(*)::integer
       FROM public.tutor_verification_provider_events)
       AS provider_events,
      (SELECT COUNT(*)::integer
       FROM public.tutor_verifications
       WHERE status = 'verified') AS verified
  `);

  assert.equal(result.rows[0].verifications, 3);
  assert.equal(result.rows[0].audit_events, 3);
  assert.equal(result.rows[0].provider_events, 0);
  assert.equal(result.rows[0].verified, 0);
});

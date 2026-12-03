"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const { Pool } = require("pg");

// Use synthetic configuration exclusively.
process.env.STRIPE_IDENTITY_ENABLED = "true";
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

// Replace the production database module.
const dbModule = require.resolve("../src/config/db");

require.cache[dbModule] = {
  id: dbModule,
  filename: dbModule,
  loaded: true,
  exports: pool,
};

const stripeService = require(
  "../src/services/stripeIdentityService"
);

const providerStates = new Map();

let providerCalls = 0;
let providerHook = null;

// Replace external Stripe retrieval with synthetic responses.
stripeService.retrieveStripeVerificationSession =
  async function (verificationId, sessionId) {
    providerCalls++;

    const state = providerStates.get(sessionId);

    if (!state) {
      throw new Error("Missing synthetic provider state.");
    }

    assert.equal(
      String(verificationId),
      state.verificationId
    );

    if (providerHook) {
      await providerHook();
    }

    return {
      sessionId,
      provider: "stripe_identity",
      environment: "test",
      providerStatus: state.status,
      hostedUrl: null,
    };
  };

// Load reconciliation after replacing provider retrieval.
const {
  reconcileStripeIdentityEvent,
  VERIFICATION_VALIDITY_DAYS,
} = require(
  "../src/services/stripeIdentityReconciliationService"
);

const {
  listTutorVerifications,
} = require("../src/services/tutorVerificationService");

const sessionOne = "vs_syntheticTutorOne";
const sessionTwo = "vs_syntheticTutorTwo";
const sessionThree = "vs_syntheticTutorThree";

// Set the authoritative synthetic provider state.
function setProvider(id, sessionId, status) {
  providerStates.set(sessionId, {
    verificationId: String(id),
    status,
  });
}

// Generate synthetic Stripe lifecycle events.
function makeEvent(eventId, id, sessionId, status) {
  return {
    id: `evt_reconcile${eventId}`,
    object: "event",
    livemode: false,
    type: `identity.verification_session.${status}`,
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: "identity.verification_session",
        livemode: false,
        client_reference_id:
          `tulinkup_test_identity_${id}`,
        status,
      },
    },
  };
}

// Retrieve the current local verification record.
async function getRecord(id) {
  const result = await pool.query(
    `SELECT *
     FROM public.tutor_verifications
     WHERE id = $1`,
    [id]
  );

  assert.equal(result.rowCount, 1);
  return result.rows[0];
}

// Count processed provider events.
async function countProviderEvents(eventId) {
  const result = await pool.query(
    `SELECT COUNT(*)::integer AS total
     FROM public.tutor_verification_provider_events
     WHERE provider_event_id = $1`,
    [`evt_reconcile${eventId}`]
  );

  return result.rows[0].total;
}

// Retrieve provider-linked audit history.
async function getAuditEvents(id) {
  const result = await pool.query(
    `SELECT *
     FROM public.tutor_verification_events
     WHERE verification_id = $1
       AND provider_event_record_id IS NOT NULL
     ORDER BY id`,
    [id]
  );

  return result.rows;
}

// Confirm the database and initial test fixtures.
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

  const records = await pool.query(`
    SELECT id, tutor_user_id, status,
           provider_session_id
    FROM public.tutor_verifications
    ORDER BY id
  `);

  assert.equal(records.rowCount, 3);

  assert.deepEqual(
    records.rows.map(row => [
      String(row.id),
      String(row.tutor_user_id),
      row.status,
      row.provider_session_id,
    ]),
    [
      ["1", "1", "pending", sessionOne],
      ["2", "2", "pending", sessionTwo],
      ["3", "7", "pending", null],
    ]
  );

  const events = await pool.query(`
    SELECT COUNT(*)::integer AS total
    FROM public.tutor_verification_provider_events
  `);

  assert.equal(events.rows[0].total, 0);
});

test.after(async () => {
  await pool.end();
});

// Provider lifecycle tests.

test("processing moves pending verification under review", async () => {
  setProvider("1", sessionOne, "processing");

  const result = await reconcileStripeIdentityEvent(
    makeEvent("One", "1", sessionOne, "processing")
  );

  assert.equal(result.action, "update");
  assert.equal(result.status, "under_review");

  const record = await getRecord("1");

  assert.equal(record.status, "under_review");
  assert.equal(record.provider_status, "processing");
  assert.ok(record.reviewed_at);
  assert.equal(record.reviewed_by, null);
  assert.equal(record.verified_at, null);
});

test("processing creates a provider-linked audit event", async () => {
  const events = await getAuditEvents("1");

  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, "review_started");
  assert.equal(events[0].previous_status, "pending");
  assert.equal(events[0].new_status, "under_review");
  assert.equal(events[0].actor_user_id, null);
  assert.ok(events[0].provider_event_record_id);
});

test("duplicate events do not contact the provider again", async () => {
  const callsBefore = providerCalls;

  const result = await reconcileStripeIdentityEvent(
    makeEvent("One", "1", sessionOne, "processing")
  );

  assert.equal(result.action, "duplicate");
  assert.equal(providerCalls, callsBefore);
  assert.equal(await countProviderEvents("One"), 1);
  assert.equal((await getAuditEvents("1")).length, 1);
});

test("conflicting reuse of a provider event ID is rejected", async () => {
  await assert.rejects(
    reconcileStripeIdentityEvent(
      makeEvent("One", "2", sessionTwo, "processing")
    ),
    error => error.statusCode === 409
  );
});

test("provider retry preserves under-review status", async () => {
  setProvider("1", sessionOne, "requires_input");

  const result = await reconcileStripeIdentityEvent(
    makeEvent("Retry", "1", sessionOne, "requires_input")
  );

  assert.equal(result.action, "no_change");
  assert.equal(result.status, "under_review");
  assert.equal(result.providerStatus, "requires_input");
  assert.equal((await getAuditEvents("1")).length, 1);
});

test("successful verification updates the local record", async () => {
  setProvider("1", sessionOne, "verified");

  const result = await reconcileStripeIdentityEvent(
    makeEvent("Success", "1", sessionOne, "verified")
  );

  assert.equal(result.action, "update");
  assert.equal(result.status, "verified");

  const record = await getRecord("1");

  assert.equal(record.provider_status, "verified");
  assert.ok(record.verified_at);
  assert.ok(record.expires_at);
});

test("verification expiry follows the configured policy", async () => {
  const record = await getRecord("1");

  const duration =
    record.expires_at.getTime() -
    record.verified_at.getTime();

  const expected =
    VERIFICATION_VALIDITY_DAYS * 86400000;

  // Allow a daylight-saving adjustment if applicable.
  assert.ok(
    Math.abs(duration - expected) <= 3600000
  );
});

test("verified status creates a linked audit record", async () => {
  const events = await getAuditEvents("1");

  assert.equal(events.length, 2);
  assert.equal(events[1].event_type, "verified");
  assert.equal(events[1].previous_status, "under_review");
  assert.equal(events[1].new_status, "verified");
  assert.equal(events[1].reason_code, "documents_accepted");
});

test("outdated event uses authoritative provider state", async () => {
  const before = await getRecord("1");

  // Event says processing, but provider still says verified.
  const result = await reconcileStripeIdentityEvent(
    makeEvent("Old", "1", sessionOne, "processing")
  );

  assert.equal(result.action, "no_change");
  assert.equal(result.status, "verified");

  const after = await getRecord("1");

  assert.equal(
    after.verified_at.getTime(),
    before.verified_at.getTime()
  );

  assert.equal(
    after.expires_at.getTime(),
    before.expires_at.getTime()
  );

  assert.equal((await getAuditEvents("1")).length, 2);
});

test("conflicting provider state requires manual review", async () => {
  setProvider("1", sessionOne, "canceled");

  await assert.rejects(
    reconcileStripeIdentityEvent(
      makeEvent("Conflict", "1", sessionOne, "canceled")
    ),
    error => error.statusCode === 503
  );

  assert.equal((await getRecord("1")).status, "verified");
  assert.equal(await countProviderEvents("Conflict"), 0);

  setProvider("1", sessionOne, "verified");
});

test("incorrect provider session is rejected", async () => {
  await assert.rejects(
    reconcileStripeIdentityEvent(
      makeEvent("Wrong", "1", sessionTwo, "verified")
    ),
    error => error.statusCode === 409
  );

  assert.equal(await countProviderEvents("Wrong"), 0);
});

test("live-mode provider events are rejected", async () => {
  const event = makeEvent(
    "Live", "1", sessionOne, "verified"
  );

  event.livemode = true;

  await assert.rejects(
    reconcileStripeIdentityEvent(event),
    error => error.statusCode === 400
  );

  assert.equal(await countProviderEvents("Live"), 0);
});

test("unrelated provider events are ignored", async () => {
  const event = makeEvent(
    "Unrelated", "1", sessionOne, "verified"
  );

  event.type = "checkout.session.completed";

  const result =
    await reconcileStripeIdentityEvent(event);

  assert.equal(result.action, "ignored");
  assert.equal(await countProviderEvents("Unrelated"), 0);
});

// Stale snapshot and transaction rollback tests.

test("stale snapshot is rejected without recording the event", async () => {
  setProvider("2", sessionTwo, "verified");

  providerHook = async () => {
    await pool.query(
      `UPDATE public.tutor_verifications
       SET updated_at = clock_timestamp()
       WHERE id = $1`,
      ["2"]
    );
  };

  try {
    await assert.rejects(
      reconcileStripeIdentityEvent(
        makeEvent("Stale", "2", sessionTwo, "verified")
      ),
      error => error.statusCode === 503
    );
  } finally {
    providerHook = null;
  }

  assert.equal((await getRecord("2")).status, "pending");
  assert.equal(await countProviderEvents("Stale"), 0);
});

test("audit insertion failure rolls back all reconciliation changes", async () => {
  // Inject a failure immediately before the audit insert.
  const failingDatabase = {
    query: (...args) => pool.query(...args),

    async connect() {
      const client = await pool.connect();

      return {
        async query(sql, params) {
          if (
            typeof sql === "string" &&
            /INSERT INTO public\.tutor_verification_events\s*\(/i
              .test(sql)
          ) {
            throw new Error("Synthetic audit failure");
          }

          return client.query(sql, params);
        },

        release(error) {
          client.release(error);
        },
      };
    },
  };

  await assert.rejects(
    reconcileStripeIdentityEvent(
      makeEvent("Rollback", "2", sessionTwo, "verified"),
      failingDatabase
    ),
    /Synthetic audit failure/
  );

  const record = await getRecord("2");

  assert.equal(record.status, "pending");
  assert.equal(record.verified_at, null);
  assert.equal(record.expires_at, null);
  assert.equal(await countProviderEvents("Rollback"), 0);
  assert.equal((await getAuditEvents("2")).length, 0);
});

test("previously failed event can be retried successfully", async () => {
  const result = await reconcileStripeIdentityEvent(
    makeEvent("Rollback", "2", sessionTwo, "verified")
  );

  assert.equal(result.status, "verified");
  assert.equal(await countProviderEvents("Rollback"), 1);
  assert.equal((await getAuditEvents("2")).length, 1);
});

// Early webhook and concurrency tests.

test("provider event can associate a reserved session", async () => {
  setProvider("3", sessionThree, "processing");

  const result = await reconcileStripeIdentityEvent(
    makeEvent("Early", "3", sessionThree, "processing")
  );

  assert.equal(result.status, "under_review");

  const record = await getRecord("3");

  assert.equal(record.provider_session_id, sessionThree);
});

test("concurrent duplicate events preserve one transition", async () => {
  setProvider("3", sessionThree, "canceled");

  const event = makeEvent(
    "Concurrent", "3", sessionThree, "canceled"
  );

  const results = await Promise.allSettled(
    Array.from(
      { length: 6 },
      () => reconcileStripeIdentityEvent(event)
    )
  );

  assert.ok(
    results.some(
      result =>
        result.status === "fulfilled" &&
        result.value.action === "update"
    )
  );

  for (const result of results) {
    if (result.status === "rejected") {
      assert.equal(result.reason.statusCode, 503);
    }
  }

  assert.equal(
    (await getRecord("3")).status,
    "requires_resubmission"
  );

  assert.equal(
    await countProviderEvents("Concurrent"),
    1
  );

  const events = await getAuditEvents("3");

  assert.equal(
    events.filter(
      event =>
        event.event_type === "resubmission_requested"
    ).length,
    1
  );
});

test("retry after concurrent processing returns duplicate", async () => {
  const result = await reconcileStripeIdentityEvent(
    makeEvent(
      "Concurrent", "3", sessionThree, "canceled"
    )
  );

  assert.equal(result.action, "duplicate");
});

test("closed verification cannot be reopened automatically", async () => {
  setProvider("3", sessionThree, "verified");

  const result = await reconcileStripeIdentityEvent(
    makeEvent("Closed", "3", sessionThree, "verified")
  );

  assert.equal(result.action, "ignored_closed_record");

  const record = await getRecord("3");

  assert.equal(record.status, "requires_resubmission");
  assert.equal(record.verified_at, null);
});

test("tutor can retrieve their reconciled verification status", async () => {
  const records = await listTutorVerifications("1");

  assert.equal(records.length, 1);
  assert.equal(records[0].status, "verified");
  assert.equal(records[0].environment, "test");
  assert.equal(records[0].currently_verified, true);
});

test("disabled creation flag allows existing reconciliation", async () => {
  process.env.STRIPE_IDENTITY_ENABLED = "false";

  try {
    setProvider("1", sessionOne, "verified");

    const callsBefore = providerCalls;
    const before = await getRecord("1");

    const result = await reconcileStripeIdentityEvent(
      makeEvent("Disabled", "1", sessionOne, "verified")
    );

    assert.equal(result.action, "no_change");
    assert.equal(result.status, "verified");
    assert.equal(providerCalls, callsBefore + 1);

    const after = await getRecord("1");

    assert.equal(
      after.verified_at.getTime(),
      before.verified_at.getTime()
    );

    assert.equal(
      after.expires_at.getTime(),
      before.expires_at.getTime()
    );

    assert.equal(await countProviderEvents("Disabled"), 1);

    const duplicate = await reconcileStripeIdentityEvent(
      makeEvent("Disabled", "1", sessionOne, "verified")
    );

    assert.equal(duplicate.action, "duplicate");
    assert.equal(providerCalls, callsBefore + 1);
    assert.equal(await countProviderEvents("Disabled"), 1);

  } finally {
    process.env.STRIPE_IDENTITY_ENABLED = "true";
  }
});

test("final database state contains only expected records", async () => {
  const result = await pool.query(`
    SELECT
      (SELECT COUNT(*)::integer
       FROM public.tutor_verifications)
        AS verifications,

      (SELECT COUNT(*)::integer
       FROM public.tutor_verifications
       WHERE status = 'verified')
        AS verified,

      (SELECT COUNT(*)::integer
       FROM public.tutor_verifications
       WHERE status = 'requires_resubmission')
        AS requires_resubmission,

      (SELECT COUNT(*)::integer
       FROM public.tutor_verification_events)
        AS audit_events,

      (SELECT COUNT(*)::integer
       FROM public.tutor_verification_provider_events)
        AS provider_events,

      (SELECT COUNT(*)::integer
       FROM public.tutor_verification_documents)
        AS documents
  `);

  const row = result.rows[0];

  assert.equal(row.verifications, 3);
  assert.equal(row.verified, 2);
  assert.equal(row.requires_resubmission, 1);
  assert.equal(row.audit_events, 8);
  assert.equal(row.provider_events, 9);
  assert.equal(row.documents, 0);
});

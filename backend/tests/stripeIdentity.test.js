"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateStripeSessionId,
  buildVerificationReference,
  buildVerificationIdempotencyKey,
  validateHostedVerificationUrl,
  normalizeStripeVerificationSession,
} = require("../src/services/stripeIdentityService");

const {
  decideStripeIdentityStatus,
} = require("../src/services/stripeIdentityStatusService");

const {
  parseVerificationReference,
  normalizeStripeIdentityEvent,
} = require("../src/utils/stripeIdentityEvent");

// Generate a synthetic Stripe session for local testing.
function makeSession(overrides = {}) {
  return {
    id: "vs_test123",
    object: "identity.verification_session",
    livemode: false,
    client_reference_id: "tulinkup_test_identity_123",
    status: "requires_input",
    url: "https://verify.stripe.com/test-session",
    ...overrides,
  };
}

// Generate a synthetic Stripe event.
function makeEvent(overrides = {}) {
  return {
    id: "evt_test123",
    object: "event",
    livemode: false,
    type: "identity.verification_session.requires_input",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: makeSession(),
    },
    ...overrides,
  };
}

// Provider session identifiers.

test("accepts a valid Stripe session identifier", () => {
  assert.equal(
    validateStripeSessionId("vs_test123"),
    "vs_test123"
  );
});

for (const value of [
  null,
  "",
  "pi_test123",
  "vs_test/123",
  "vs_test 123",
]) {
  test(`rejects invalid session ID: ${value}`, () => {
    assert.throws(() => validateStripeSessionId(value));
  });
}

// Local verification references and idempotency.

test("creates a valid local verification reference", () => {
  assert.equal(
    buildVerificationReference("123"),
    "tulinkup_test_identity_123"
  );
});

test("creates a stable idempotency key", () => {
  assert.equal(
    buildVerificationIdempotencyKey("123"),
    buildVerificationIdempotencyKey("123")
  );
});

test("different records have different idempotency keys", () => {
  assert.notEqual(
    buildVerificationIdempotencyKey("123"),
    buildVerificationIdempotencyKey("124")
  );
});

test("parses a valid local verification reference", () => {
  assert.equal(
    parseVerificationReference("tulinkup_test_identity_123"),
    "123"
  );
});

for (const reference of [
  null,
  "tulinkup_live_identity_123",
  "tulinkup_test_identity_0",
  "tulinkup_test_identity_-1",
  "tulinkup_test_identity_001",
  "tulinkup_test_identity_9223372036854775808",
]) {
  test(`rejects invalid reference: ${reference}`, () => {
    assert.throws(
      () => parseVerificationReference(reference)
    );
  });
}

// Hosted verification URL protection.

test("accepts an HTTPS Stripe verification URL", () => {
  assert.equal(
    validateHostedVerificationUrl(
      "https://verify.stripe.com/test"
    ),
    "https://verify.stripe.com/test"
  );
});

for (const url of [
  null,
  "http://verify.stripe.com/test",
  "https://example.com/test",
  "https://verify.stripe.com.example.com/test",
  "https://verify.stripe.com@example.com/test",
  "https://user:password@verify.stripe.com/test",
  "https://verify.stripe.com:8443/test",
  "javascript:alert(1)",
]) {
  test(`rejects unsafe hosted URL: ${url}`, () => {
    assert.equal(validateHostedVerificationUrl(url), null);
  });
}

// Stripe session normalization.

test("normalizes a valid sandbox session", () => {
  const result = normalizeStripeVerificationSession(
    makeSession(),
    "123"
  );

  assert.equal(result.sessionId, "vs_test123");
  assert.equal(result.provider, "stripe_identity");
  assert.equal(result.environment, "test");
  assert.equal(result.providerStatus, "requires_input");
  assert.equal(
    result.hostedUrl,
    "https://verify.stripe.com/test-session"
  );
});

test("rejects live-mode sessions", () => {
  assert.throws(() =>
    normalizeStripeVerificationSession(
      makeSession({ livemode: true }),
      "123"
    )
  );
});

test("rejects a session belonging to another reference", () => {
  assert.throws(() =>
    normalizeStripeVerificationSession(
      makeSession(),
      "456"
    )
  );
});

test("rejects unsupported provider statuses", () => {
  assert.throws(() =>
    normalizeStripeVerificationSession(
      makeSession({ status: "unknown" }),
      "123"
    )
  );
});

test("rejects malformed session identifiers", () => {
  assert.throws(() =>
    normalizeStripeVerificationSession(
      makeSession({ id: "invalid" }),
      "123"
    )
  );
});

for (const status of [
  "processing",
  "verified",
  "canceled",
]) {
  test(`withholds hosted URL for ${status}`, () => {
    const result = normalizeStripeVerificationSession(
      makeSession({ status }),
      "123"
    );

    assert.equal(result.hostedUrl, null);
  });
}

// Provider status decisions.

const transitions = [
  ["pending", "requires_input", "pending", "no_change"],
  ["pending", "processing", "under_review", "update"],
  ["pending", "verified", "verified", "update"],
  ["pending", "canceled", "requires_resubmission", "update"],
  ["under_review", "requires_input", "under_review", "no_change"],
  ["under_review", "processing", "under_review", "no_change"],
  ["under_review", "verified", "verified", "update"],
  ["under_review", "canceled", "requires_resubmission", "update"],
  ["verified", "verified", "verified", "no_change"],
  ["verified", "processing", "verified", "requires_review"],
  ["verified", "requires_input", "verified", "requires_review"],
  ["verified", "canceled", "verified", "requires_review"],
];

for (const [
  current,
  provider,
  expected,
  action,
] of transitions) {
  test(`status decision: ${current} + ${provider}`, () => {
    const result = decideStripeIdentityStatus(
      current,
      provider
    );

    assert.equal(result.previousStatus, current);
    assert.equal(result.newStatus, expected);
    assert.equal(result.action, action);
  });
}

for (const status of [
  "rejected",
  "requires_resubmission",
  "expired",
  "revoked",
]) {
  test(`does not reopen ${status} records`, () => {
    const result = decideStripeIdentityStatus(
      status,
      "verified"
    );

    assert.equal(result.action, "ignore");
    assert.equal(result.newStatus, status);
  });
}

test("rejects an invalid local status", () => {
  assert.throws(() =>
    decideStripeIdentityStatus("invalid", "verified")
  );
});

test("rejects an invalid provider status", () => {
  assert.throws(() =>
    decideStripeIdentityStatus("pending", "invalid")
  );
});

test("successful verification produces an audit decision", () => {
  const result = decideStripeIdentityStatus(
    "under_review",
    "verified"
  );

  assert.equal(result.eventType, "verified");
  assert.equal(result.reasonCode, "documents_accepted");
});

// Webhook event structure validation.

test("normalizes a valid provider event", () => {
  const result = normalizeStripeIdentityEvent(makeEvent());

  assert.equal(result.verificationId, "123");
  assert.equal(result.providerEventId, "evt_test123");
  assert.equal(result.providerSessionId, "vs_test123");
  assert.equal(result.environment, "test");
});

test("ignores unrelated Stripe events", () => {
  assert.equal(
    normalizeStripeIdentityEvent(
      makeEvent({ type: "checkout.session.completed" })
    ),
    null
  );
});

test("rejects live-mode events", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ livemode: true })
    )
  );
});

test("rejects connected-account events", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ account: "acct_test123" })
    )
  );
});

test("rejects unexpected event context", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ context: "unexpected" })
    )
  );
});

test("rejects invalid event identifiers", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ id: "invalid" })
    )
  );
});

test("rejects invalid event timestamps", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ created: -1 })
    )
  );
});

test("rejects excessively future-dated events", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({
        created: Math.floor(Date.now() / 1000) + 600,
      })
    )
  );
});

test("rejects missing event session objects", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({ data: {} })
    )
  );
});

test("rejects conflicting event and session statuses", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({
        type: "identity.verification_session.verified",
      })
    )
  );
});

test("rejects live sessions inside sandbox events", () => {
  assert.throws(() =>
    normalizeStripeIdentityEvent(
      makeEvent({
        data: {
          object: makeSession({ livemode: true }),
        },
      })
    )
  );
});

for (const status of [
  "requires_input",
  "processing",
  "verified",
  "canceled",
]) {
  test(`accepts consistent ${status} lifecycle events`, () => {
    const result = normalizeStripeIdentityEvent(
      makeEvent({
        type: `identity.verification_session.${status}`,
        data: {
          object: makeSession({ status }),
        },
      })
    );

    assert.equal(result.verificationId, "123");
  });
}

test("normalized events exclude sensitive payload fields", () => {
  const result = normalizeStripeIdentityEvent(
    makeEvent({
      data: {
        object: makeSession({
          client_secret: "synthetic-secret",
          verified_outputs: {
            first_name: "Synthetic",
            last_name: "Person",
          },
        }),
      },
    })
  );

  assert.deepEqual(
    Object.keys(result).sort(),
    [
      "verificationId",
      "provider",
      "environment",
      "providerEventId",
      "eventType",
      "providerSessionId",
      "providerCreatedAt",
    ].sort()
  );
});

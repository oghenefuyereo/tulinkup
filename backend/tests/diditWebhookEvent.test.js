"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  parseDiditWebhookEvent,
  SUPPORTED_WEBHOOK_TYPES,
} = require("../src/utils/diditWebhookEvent");

const config = {
  applicationId: "11111111-1111-4111-8111-111111111111",
  workflowId: "22222222-2222-4222-8222-222222222222",
};

const payload = {
  event_id: "33333333-3333-4333-8333-333333333333",
  session_id: "44444444-4444-4444-8444-444444444444",
  application_id: config.applicationId,
  workflow_id: config.workflowId,
  workflow_version: 1,
  webhook_type: "status.updated",
  status: "Approved",
  vendor_data: "9001",
  metadata: {
    attempt_id: "55555555-5555-4555-8555-555555555555",
  },
  timestamp: 1796342400,
  created_at: 1796342390,
};

function parse(overrides = {}) {
  return parseDiditWebhookEvent(
    { ...payload, ...overrides },
    config
  );
}

test("Parses a valid webhook event", () => {
  const result = parse();

  assert.equal(result.eventId, payload.event_id);
  assert.equal(result.sessionId, payload.session_id);
  assert.equal(result.applicationId, config.applicationId);
  assert.equal(result.workflowId, config.workflowId);
  assert.equal(result.workflowVersion, 1);
  assert.equal(result.tutorUserId, "9001");
  assert.equal(result.providerStatus, "Approved");
  assert.equal(result.attemptId, payload.metadata.attempt_id);
  assert.equal(
    result.providerCreatedAt,
    new Date(payload.created_at * 1000).toISOString()
  );
});

test("Returns an immutable event", () => {
  assert.equal(Object.isFrozen(parse()), true);
});

test("Supports only selected webhook types", () => {
  assert.deepEqual(SUPPORTED_WEBHOOK_TYPES, [
    "status.updated",
    "data.updated",
  ]);
});

test("Accepts data.updated events", () => {
  assert.equal(
    parse({ webhook_type: "data.updated" }).eventType,
    "data.updated"
  );
});

test("Excludes sensitive identity information", () => {
  const result = parse({
    decision: {
      full_name: "Synthetic Person",
      document_number: "SYNTHETIC-ID",
      selfie: "private-image",
    },
    metadata: {
      ...payload.metadata,
      private_information: "private-value",
    },
  });

  assert.deepEqual(Object.keys(result).sort(), [
    "applicationId",
    "attemptId",
    "eventId",
    "eventType",
    "providerCreatedAt",
    "providerStatus",
    "sessionId",
    "tutorUserId",
    "workflowId",
    "workflowVersion",
  ].sort());

  assert.equal(
    JSON.stringify(result).includes("SYNTHETIC-ID"),
    false
  );
});

for (const status of [
  "Not Started",
  "In Progress",
  "Awaiting User",
  "In Review",
  "Approved",
  "Declined",
  "Resubmitted",
  "Abandoned",
  "Expired",
  "Kyc Expired",
]) {
  test(`Accepts provider status: ${status}`, () => {
    assert.equal(
      parse({ status }).providerStatus,
      status
    );
  });
}

for (const field of [
  "event_id",
  "session_id",
  "application_id",
  "workflow_id",
]) {
  test(`Rejects invalid identifier: ${field}`, () => {
    assert.throws(
      () => parse({ [field]: "invalid-id" }),
      { statusCode: 400 }
    );
  });
}

test("Rejects a different application", () => {
  assert.throws(
    () => parse({
      application_id:
        "66666666-6666-4666-8666-666666666666",
    }),
    { statusCode: 403 }
  );
});

test("Rejects a different workflow", () => {
  assert.throws(
    () => parse({
      workflow_id:
        "77777777-7777-4777-8777-777777777777",
    }),
    { statusCode: 403 }
  );
});

test("Rejects unsupported event types", () => {
  assert.throws(
    () => parse({ webhook_type: "unknown.event" }),
    { statusCode: 400 }
  );
});

test("Rejects unsupported verification status", () => {
  assert.throws(
    () => parse({ status: "Unknown" }),
    { statusCode: 400 }
  );
});

for (const vendor_data of [
  null,
  9001,
  "",
  "-1",
  "0",
  "09001",
  "9223372036854775808",
]) {
  test(`Rejects invalid tutor reference: ${vendor_data}`, () => {
    assert.throws(
      () => parse({ vendor_data }),
      { statusCode: 400 }
    );
  });
}

for (const metadata of [
  null,
  [],
  {},
  { attempt_id: "invalid" },
]) {
  test(`Rejects invalid metadata: ${JSON.stringify(metadata)}`, () => {
    assert.throws(
      () => parse({ metadata }),
      { statusCode: 400 }
    );
  });
}

for (const workflow_version of [
  0,
  -1,
  1.5,
  "1",
]) {
  test(`Rejects invalid workflow version: ${workflow_version}`, () => {
    assert.throws(
      () => parse({ workflow_version }),
      { statusCode: 400 }
    );
  });
}

for (const created_at of [
  0,
  -1,
  1796342401,
  1796342390.5,
  "1796342390",
]) {
  test(`Rejects invalid creation timestamp: ${created_at}`, () => {
    assert.throws(
      () => parse({ created_at }),
      { statusCode: 400 }
    );
  });
}

test("Rejects a missing delivery timestamp", () => {
  assert.throws(
    () => parse({ timestamp: undefined }),
    { statusCode: 400 }
  );
});

test("Rejects missing application configuration", () => {
  assert.throws(
    () => parseDiditWebhookEvent(payload, {
      workflowId: config.workflowId,
    }),
    { statusCode: 503 }
  );
});

test("Rejects missing workflow configuration", () => {
  assert.throws(
    () => parseDiditWebhookEvent(payload, {
      applicationId: config.applicationId,
    }),
    { statusCode: 503 }
  );
});

test("Rejects a null webhook payload", () => {
  assert.throws(
    () => parseDiditWebhookEvent(null, config),
    { statusCode: 400 }
  );
});

test("Rejects an array webhook payload", () => {
  assert.throws(
    () => parseDiditWebhookEvent([], config),
    { statusCode: 400 }
  );
});

test("Provider approval does not directly grant verification", () => {
  const result = parse({ status: "Approved" });

  assert.equal(result.providerStatus, "Approved");
  assert.equal(Object.hasOwn(result, "verified"), false);
  assert.equal(Object.hasOwn(result, "verifiedAt"), false);
  assert.equal(Object.hasOwn(result, "expiresAt"), false);
});

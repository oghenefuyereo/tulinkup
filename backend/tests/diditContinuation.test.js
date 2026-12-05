"use strict";

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");

Object.assign(process.env, {
  DIDIT_ENABLED: "true",
  DIDIT_ENVIRONMENT: "test",
  DIDIT_API_KEY: "sk_test_mock_only",
  DIDIT_WORKFLOW_ID: "11111111-1111-4111-8111-111111111111",
  DIDIT_WEBHOOK_SECRET: "mock-webhook-secret",
  DIDIT_CALLBACK_URL: "https://example.invalid/verification",
});

const {
  DIDIT_STATUSES,
  retrieveVerificationDecision,
  retrieveVerificationContinuation,
} = require("../src/services/diditService");

const input = {
  tutorUserId: "9001",
  sessionId: "33333333-3333-4333-8333-333333333333",
  attemptId: "22222222-2222-4222-8222-222222222222",
};

const sessionUrl =
  "https://verify.didit.me/session/synthetic-test-session";

const validDecision = {
  session_id: input.sessionId,
  workflow_id: process.env.DIDIT_WORKFLOW_ID,
  vendor_data: input.tutorUserId,
  metadata: {
    attempt_id: input.attemptId,
  },
  status: "In Progress",
  session_url: sessionUrl,
  decision: {
    document_number: "PRIVATE-TEST-DATA",
    biometric_data: "PRIVATE-TEST-DATA",
  },
  session_token: "private-test-token",
};

let calls = 0;

function blockNetwork() {
  global.fetch = async () => {
    throw new Error("Real network requests are prohibited.");
  };
}

blockNetwork();

function mockResponse(data, status = 200) {
  global.fetch = async (url, options) => {
    calls++;

    assert.equal(
      url,
      `https://verification.didit.me/v3/session/${input.sessionId}/decision/`
    );

    assert.equal(options.method, "GET");
    assert.equal(options.headers["x-api-key"], "sk_test_mock_only");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.body, undefined);
    assert.ok(options.signal);

    return new Response(JSON.stringify(data), {
      status,
      headers: {
        "Content-Type": "application/json",
      },
    });
  };
}

afterEach(() => {
  calls = 0;
  process.env.DIDIT_ENABLED = "true";
  process.env.DIDIT_ENVIRONMENT = "test";
  blockNetwork();
});

for (const status of [
  "Not Started",
  "In Progress",
  "Awaiting User",
]) {
  test(`Allows continuation for ${status}`, async () => {
    mockResponse({
      ...validDecision,
      status,
    });

    const result =
      await retrieveVerificationContinuation(input);

    assert.equal(result.verificationUrl, sessionUrl);
    assert.equal(result.environment, "test");
    assert.equal(result.status, status);
    assert.equal(calls, 1);
  });
}

for (const status of DIDIT_STATUSES.filter(
  (value) => ![
    "Not Started",
    "In Progress",
    "Awaiting User",
  ].includes(value)
)) {
  test(`Blocks continuation for ${status}`, async () => {
    mockResponse({
      ...validDecision,
      status,
    });

    const result =
      await retrieveVerificationContinuation(input);

    assert.equal(result.verificationUrl, null);
    assert.equal(calls, 1);
  });
}

test("Missing continuation URL is handled safely", async () => {
  const data = { ...validDecision };
  delete data.session_url;

  mockResponse(data);

  const result =
    await retrieveVerificationContinuation(input);

  assert.equal(result.verificationUrl, null);
  assert.equal(calls, 1);
});

for (const url of [
  "https://example.invalid/session/test",
  "http://verify.didit.me/session/test",
  "https://verify.didit.me.example.invalid/session/test",
  "https://user:password@verify.didit.me/session/test",
  "https://verify.didit.me/session/test#fragment",
  "https://verify.didit.me/unexpected/test",
  "javascript:alert(1)",
  "https://verify.didit.me/session/",
  "https://verify.didit.me/session/?token=test",
  " https://verify.didit.me/session/test",
  "https://verify.didit.me/session/test ",
  12345,
  { url: "https://verify.didit.me/session/test" },
  ["https://verify.didit.me/session/test"],
]) {
  test(`Rejects unsafe continuation URL: ${url}`, async () => {
    mockResponse({
      ...validDecision,
      session_url: url,
    });

    await assert.rejects(
      () => retrieveVerificationContinuation(input)
    );

    assert.equal(calls, 1);
  });
}

for (const [field, value] of [
  ["session_id", "44444444-4444-4444-8444-444444444444"],
  ["workflow_id", "55555555-5555-4555-8555-555555555555"],
  ["vendor_data", "9002"],
  ["metadata", null],
  ["metadata", { attempt_id: "wrong-attempt" }],
  ["status", "Unknown"],
]) {
  test(`Rejects mismatched provider field: ${field}`, async () => {
    mockResponse({
      ...validDecision,
      [field]: value,
    });

    await assert.rejects(
      () => retrieveVerificationContinuation(input),
      { code: "INVALID_DECISION_RESPONSE" }
    );

    assert.equal(calls, 1);
  });
}

test("Ordinary decision retrieval never exposes the URL", async () => {
  mockResponse(validDecision);

  const result =
    await retrieveVerificationDecision(input);

  assert.deepEqual(result, {
    sessionId: input.sessionId,
    attemptId: input.attemptId,
    status: "In Progress",
    environment: "test",
  });
});

test("Continuation excludes sensitive identity data", async () => {
  mockResponse(validDecision);

  const result =
    await retrieveVerificationContinuation(input);

  const serialized = JSON.stringify(result);

  assert.equal(serialized.includes("PRIVATE-TEST-DATA"), false);
  assert.equal(serialized.includes("private-test-token"), false);
});

test("Disabled integration prevents continuation", async () => {
  process.env.DIDIT_ENABLED = "false";

  mockResponse(validDecision);

  await assert.rejects(
    () => retrieveVerificationContinuation(input)
  );

  assert.equal(calls, 0);
});

test("Live environment remains prohibited", async () => {
  process.env.DIDIT_ENVIRONMENT = "live";

  mockResponse(validDecision);

  await assert.rejects(
    () => retrieveVerificationContinuation(input)
  );

  assert.equal(calls, 0);
});

test("Provider failure does not trigger retries", async () => {
  mockResponse({}, 503);

  await assert.rejects(
    () => retrieveVerificationContinuation(input),
    { code: "DECISION_RETRIEVAL_FAILED" }
  );

  assert.equal(calls, 1);
});

test("Provider timeout is handled safely", async () => {
  global.fetch = async () => {
    calls++;
    throw new DOMException("Mock timeout", "TimeoutError");
  };

  await assert.rejects(
    () => retrieveVerificationContinuation(input),
    { code: "DECISION_RETRIEVAL_FAILED" }
  );

  assert.equal(calls, 1);
});

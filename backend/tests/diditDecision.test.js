"use strict";

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// Use synthetic credentials exclusively.
Object.assign(process.env, {
  DIDIT_ENABLED: "true",
  DIDIT_ENVIRONMENT: "test",
  DIDIT_API_KEY: "sk_test_mock_only",
  DIDIT_WORKFLOW_ID: "11111111-1111-4111-8111-111111111111",
  DIDIT_WEBHOOK_SECRET: "mock-webhook-secret",
  DIDIT_CALLBACK_URL: "https://example.invalid/verification",
});

const {
  retrieveVerificationDecision,
} = require("../src/services/diditService");

const input = {
  tutorUserId: "9001",
  sessionId: "33333333-3333-4333-8333-333333333333",
  attemptId: "22222222-2222-4222-8222-222222222222",
};

const validDecision = {
  session_id: input.sessionId,
  workflow_id: process.env.DIDIT_WORKFLOW_ID,
  vendor_data: input.tutorUserId,
  metadata: {
    attempt_id: input.attemptId,
  },
  status: "Approved",
  decision: {
    full_name: "Synthetic Test User",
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
  global.fetch = async () => {
    calls++;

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

test("Retrieves an authenticated verification decision", async () => {
  mockResponse(validDecision);

  const result = await retrieveVerificationDecision(input);

  assert.deepEqual(result, {
    sessionId: input.sessionId,
    attemptId: input.attemptId,
    status: "Approved",
    environment: "test",
  });

  assert.equal(calls, 1);
});

test("Uses the correct authenticated GET endpoint", async () => {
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
    assert.ok(options.signal);
    assert.equal(options.body, undefined);

    return new Response(JSON.stringify(validDecision));
  };

  await retrieveVerificationDecision(input);
  assert.equal(calls, 1);
});

test("Does not expose sensitive identity information", async () => {
  mockResponse(validDecision);

  const result = await retrieveVerificationDecision(input);
  const serialized = JSON.stringify(result);

  assert.equal(serialized.includes("PRIVATE-TEST-DATA"), false);
  assert.equal(serialized.includes("private-test-token"), false);
  assert.equal(serialized.includes("Synthetic Test User"), false);
});

test("Disabled integration prevents decision requests", async () => {
  process.env.DIDIT_ENABLED = "false";
  mockResponse(validDecision);

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { statusCode: 503 }
  );

  assert.equal(calls, 0);
});

test("Live environment remains prohibited", async () => {
  process.env.DIDIT_ENVIRONMENT = "live";
  mockResponse(validDecision);

  await assert.rejects(
    () => retrieveVerificationDecision(input)
  );

  assert.equal(calls, 0);
});

for (const [field, value] of [
  ["tutorUserId", "-1"],
  ["sessionId", "invalid-session"],
  ["attemptId", "invalid-attempt"],
]) {
  test(`Rejects invalid input: ${field}`, async () => {
    mockResponse(validDecision);

    await assert.rejects(
      () => retrieveVerificationDecision({
        ...input,
        [field]: value,
      })
    );

    assert.equal(calls, 0);
  });
}

for (const [field, value] of [
  ["session_id", "44444444-4444-4444-8444-444444444444"],
  ["workflow_id", "55555555-5555-4555-8555-555555555555"],
  ["vendor_data", "9002"],
  ["metadata", null],
  ["metadata", []],
  ["metadata", {}],
  ["metadata", { attempt_id: "wrong-attempt" }],
  ["status", "Unknown"],
]) {
  test(`Rejects mismatched decision field: ${field} ${JSON.stringify(value)}`, async () => {
    mockResponse({
      ...validDecision,
      [field]: value,
    });

    await assert.rejects(
      () => retrieveVerificationDecision(input),
      { code: "INVALID_DECISION_RESPONSE" }
    );

    assert.equal(calls, 1);
  });
}

for (const status of [401, 403, 404, 429, 500, 503]) {
  test(`Handles HTTP ${status} without retrying`, async () => {
    mockResponse({ detail: "PRIVATE-TEST-DATA" }, status);

    await assert.rejects(
      () => retrieveVerificationDecision(input),
      { code: "DECISION_RETRIEVAL_FAILED" }
    );

    assert.equal(calls, 1);
  });
}

test("Handles network failure safely", async () => {
  global.fetch = async () => {
    calls++;
    throw new Error("PRIVATE-TEST-DATA");
  };

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { code: "DECISION_RETRIEVAL_FAILED" }
  );

  assert.equal(calls, 1);
});

test("Rejects malformed JSON", async () => {
  global.fetch = async () => {
    return new Response("invalid-json");
  };

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { code: "INVALID_DECISION_RESPONSE" }
  );
});

test("Rejects oversized declared decision responses", async () => {
  global.fetch = async () => {
    return new Response(JSON.stringify(validDecision), {
      headers: {
        "Content-Length": String(2 * 1024 * 1024 + 1),
      },
    });
  };

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { code: "INVALID_DECISION_RESPONSE" }
  );
});

test("Rejects oversized streamed decision responses", async () => {
  global.fetch = async () => {
    return new Response("x".repeat(2 * 1024 * 1024 + 1));
  };

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { code: "INVALID_DECISION_RESPONSE" }
  );
});

test("Rejects an empty decision response", async () => {
  global.fetch = async () => {
    return new Response(null, { status: 200 });
  };

  await assert.rejects(
    () => retrieveVerificationDecision(input),
    { code: "INVALID_DECISION_RESPONSE" }
  );
});

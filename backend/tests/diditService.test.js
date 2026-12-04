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

// Block all real network requests.
global.fetch = async () => {
  throw new Error("Real network requests are prohibited.");
};

const {
  createVerificationSession,
} = require("../src/services/diditService");

const input = {
  tutorUserId: "9001",
  attemptId: "22222222-2222-4222-8222-222222222222",
};

const validResponse = {
  session_id: "33333333-3333-4333-8333-333333333333",
  workflow_id: process.env.DIDIT_WORKFLOW_ID,
  vendor_data: "9001",
  status: "Not Started",
  url: "https://verify.didit.me/session/mock-token",
  session_token: "private-mock-token",
};

let calls = 0;

function mockResponse(data, status = 201) {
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

  global.fetch = async () => {
    throw new Error("Real network requests are prohibited.");
  };
});

test("Creates a valid verification session", async () => {
  mockResponse(validResponse);

  const result = await createVerificationSession(input);

  assert.equal(result.sessionId, validResponse.session_id);
  assert.equal(result.status, "Not Started");
  assert.equal(result.attemptId, input.attemptId);
  assert.equal(result.url, validResponse.url);
  assert.equal(calls, 1);
});

test("Sends the correct API request", async () => {
  global.fetch = async (url, options) => {
    calls++;

    assert.equal(
      url,
      "https://verification.didit.me/v3/session/"
    );

    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["x-api-key"], "sk_test_mock_only");

    const body = JSON.parse(options.body);

    assert.equal(body.vendor_data, "9001");
    assert.equal(body.workflow_id, validResponse.workflow_id);
    assert.equal(body.metadata.attempt_id, input.attemptId);
    assert.equal(body.callback, process.env.DIDIT_CALLBACK_URL);

    return new Response(JSON.stringify(validResponse), {
      status: 201,
    });
  };

  await createVerificationSession(input);
  assert.equal(calls, 1);
});

test("Does not expose the provider session token", async () => {
  mockResponse(validResponse);

  const result = await createVerificationSession(input);

  assert.deepEqual(
    Object.keys(result).sort(),
    ["attemptId", "sessionId", "status", "url"]
  );
});

test("Disabled integration prevents API requests", async () => {
  process.env.DIDIT_ENABLED = "false";
  mockResponse(validResponse);

  await assert.rejects(
    () => createVerificationSession(input),
    { statusCode: 503 }
  );

  assert.equal(calls, 0);
});

test("Rejects live environment", async () => {
  process.env.DIDIT_ENVIRONMENT = "live";
  mockResponse(validResponse);

  await assert.rejects(
    () => createVerificationSession(input)
  );

  assert.equal(calls, 0);
});

test("Rejects invalid tutor ID", async () => {
  mockResponse(validResponse);

  await assert.rejects(
    () => createVerificationSession({
      ...input,
      tutorUserId: "-1",
    })
  );

  assert.equal(calls, 0);
});

test("Rejects invalid attempt UUID", async () => {
  mockResponse(validResponse);

  await assert.rejects(
    () => createVerificationSession({
      ...input,
      attemptId: "invalid",
    }),
    { code: "INVALID_IDENTIFIER" }
  );

  assert.equal(calls, 0);
});

test("Rejects mismatched workflow", async () => {
  mockResponse({
    ...validResponse,
    workflow_id: "44444444-4444-4444-8444-444444444444",
  });

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );
});

test("Rejects mismatched tutor reference", async () => {
  mockResponse({
    ...validResponse,
    vendor_data: "9002",
  });

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );
});

test("Rejects invalid session UUID", async () => {
  mockResponse({
    ...validResponse,
    session_id: "invalid",
  });

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );
});

test("Rejects unknown provider status", async () => {
  mockResponse({
    ...validResponse,
    status: "Unknown",
  });

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );
});

for (const url of [
  "https://example.invalid/session/token",
  "http://verify.didit.me/session/token",
  "https://verify.didit.me.example.invalid/session/token",
  "https://verify.didit.me/other/token",
  "https://user:password@verify.didit.me/session/token",
]) {
  test(`Rejects unsafe session URL: ${url}`, async () => {
    mockResponse({
      ...validResponse,
      url,
    });

    await assert.rejects(
      () => createVerificationSession(input),
      { uncertain: true }
    );
  });
}

for (const status of [400, 401, 429, 500, 503]) {
  test(`HTTP ${status} remains uncertain without retry`, async () => {
    mockResponse({
      message: "Synthetic provider error",
    }, status);

    await assert.rejects(
      () => createVerificationSession(input),
      {
        code: "SESSION_CREATION_UNCERTAIN",
        uncertain: true,
      }
    );

    assert.equal(calls, 1);
  });
}

test("Network failure remains uncertain without retry", async () => {
  global.fetch = async () => {
    calls++;
    throw new Error("Synthetic network failure");
  };

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );

  assert.equal(calls, 1);
});

test("Timeout remains uncertain without retry", async () => {
  global.fetch = async () => {
    calls++;
    throw new DOMException("Synthetic timeout", "TimeoutError");
  };

  await assert.rejects(
    () => createVerificationSession(input),
    { uncertain: true }
  );

  assert.equal(calls, 1);
});

test("Malformed JSON remains uncertain", async () => {
  global.fetch = async () => {
    calls++;
    return new Response("Invalid JSON", { status: 201 });
  };

  await assert.rejects(
    () => createVerificationSession(input),
    {
      code: "INVALID_PROVIDER_RESPONSE",
      uncertain: true,
    }
  );

  assert.equal(calls, 1);
});

test("Rejects oversized declared response", async () => {
  global.fetch = async () => {
    calls++;

    return new Response(
      JSON.stringify(validResponse),
      {
        status: 201,
        headers: {
          "Content-Length": "65537",
        },
      }
    );
  };

  await assert.rejects(
    () => createVerificationSession(input),
    {
      code: "INVALID_PROVIDER_RESPONSE",
      uncertain: true,
    }
  );

  assert.equal(calls, 1);
});

test("Rejects oversized response without content length", async () => {
  mockResponse({
    ...validResponse,
    unexpected_data: "x".repeat(65536),
  });

  await assert.rejects(
    () => createVerificationSession(input),
    {
      code: "INVALID_PROVIDER_RESPONSE",
      uncertain: true,
    }
  );

  assert.equal(calls, 1);
});

test("Rejects oversized response with misleading content length", async () => {
  global.fetch = async () => {
    calls++;

    return new Response(
      JSON.stringify({
        ...validResponse,
        unexpected_data: "x".repeat(65536),
      }),
      {
        status: 201,
        headers: {
          "Content-Length": "100",
        },
      }
    );
  };

  await assert.rejects(
    () => createVerificationSession(input),
    {
      code: "INVALID_PROVIDER_RESPONSE",
      uncertain: true,
    }
  );

  assert.equal(calls, 1);
});

test("Rejects empty provider response", async () => {
  global.fetch = async () => {
    calls++;
    return new Response(null, { status: 201 });
  };

  await assert.rejects(
    () => createVerificationSession(input),
    {
      code: "INVALID_PROVIDER_RESPONSE",
      uncertain: true,
    }
  );

  assert.equal(calls, 1);
});

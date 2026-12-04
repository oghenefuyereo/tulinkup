"use strict";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");

const config = {
  enabled: true,
  environment: "test",
  applicationId: "11111111-1111-4111-8111-111111111111",
  workflowId: "22222222-2222-4222-8222-222222222222",
  webhookSecret: "synthetic-webhook-secret",
};

let enabled;
let activeConfig;
let calls;
let enqueue;

// Mock configuration without loading actual credentials.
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

      return activeConfig;
    },
  },
};

// Prevent database connections and external API requests.
const servicePath = require.resolve(
  "../src/services/diditWebhookQueueService"
);

require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: {
    async enqueueDiditEvent(event) {
      calls.push(event);
      return enqueue(event);
    },
  },
};

global.fetch = async () => {
  throw new Error("External requests prohibited.");
};

const {
  handleDiditWebhook,
} = require("../src/controllers/diditWebhookController");

const {
  canonicalizeDiditPayload,
} = require("../src/utils/diditWebhookSignature");

beforeEach(() => {
  enabled = true;
  activeConfig = { ...config };
  calls = [];
  enqueue = async () => ({
    queueId: "1",
    duplicate: false,
  });
});

function createPayload(overrides = {}) {
  const timestamp = Math.floor(Date.now() / 1000);

  return {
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
    timestamp,
    created_at: timestamp - 1,
    ...overrides,
  };
}

function sign(payload) {
  return createHmac("sha256", config.webhookSecret)
    .update(canonicalizeDiditPayload(payload))
    .digest("hex");
}

function createRequest({
  payload = createPayload(),
  signature = sign(payload),
  contentType = "application/json",
} = {}) {
  return {
    body: payload,

    is(type) {
      return contentType === type;
    },

    get(name) {
      return name.toLowerCase() === "x-signature-v2"
        ? signature
        : undefined;
    },
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,

    set(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },

    status(code) {
      this.statusCode = code;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(options) {
  const res = createResponse();

  await handleDiditWebhook(
    createRequest(options),
    res
  );

  assert.equal(
    res.headers["cache-control"],
    "no-store"
  );

  return res;
}

test("Accepts a valid authenticated webhook", async () => {
  const res = await invoke();

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { received: true });
  assert.equal(calls.length, 1);
});

test("Acknowledges a previously queued event", async () => {
  enqueue = async () => ({
    queueId: "1",
    duplicate: true,
  });

  const res = await invoke();

  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
});

test("Rejects requests while Didit is disabled", async () => {
  enabled = false;

  assert.equal((await invoke()).statusCode, 503);
  assert.equal(calls.length, 0);
});

test("Rejects missing application configuration", async () => {
  activeConfig.applicationId = "";

  assert.equal((await invoke()).statusCode, 503);
  assert.equal(calls.length, 0);
});

test("Rejects unsupported content types", async () => {
  const res = await invoke({
    contentType: "text/plain",
  });

  assert.equal(res.statusCode, 415);
  assert.equal(calls.length, 0);
});

test("Rejects a missing signature", async () => {
  const res = await invoke({ signature: null });

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test("Rejects an invalid signature", async () => {
  const res = await invoke({
    signature: "0".repeat(64),
  });

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test("Rejects a tampered payload", async () => {
  const original = createPayload();

  const res = await invoke({
    payload: { ...original, status: "Declined" },
    signature: sign(original),
  });

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test("Rejects expired authenticated webhooks", async () => {
  const timestamp =
    Math.floor(Date.now() / 1000) - 600;

  const res = await invoke({
    payload: createPayload({
      timestamp,
      created_at: timestamp - 1,
    }),
  });

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test("Rejects an incorrect application", async () => {
  const res = await invoke({
    payload: createPayload({
      application_id:
        "66666666-6666-4666-8666-666666666666",
    }),
  });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("Rejects an incorrect workflow", async () => {
  const res = await invoke({
    payload: createPayload({
      workflow_id:
        "77777777-7777-4777-8777-777777777777",
    }),
  });

  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0);
});

test("Rejects unsupported event types", async () => {
  const res = await invoke({
    payload: createPayload({
      webhook_type: "unknown.event",
    }),
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("Rejects invalid reservation metadata", async () => {
  const res = await invoke({
    payload: createPayload({ metadata: {} }),
  });

  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, 0);
});

test("Excludes sensitive data from queue storage", async () => {
  const res = await invoke({
    payload: createPayload({
      decision: {
        document_number: "SYNTHETIC-PRIVATE-ID",
        selfie: "synthetic-private-image",
      },
    }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(
    Object.hasOwn(calls[0], "decision"),
    false
  );
  assert.equal(
    JSON.stringify(calls[0]).includes(
      "SYNTHETIC-PRIVATE-ID"
    ),
    false
  );
});

test("Returns retryable failure when queue insertion fails", async () => {
  enqueue = async () => {
    throw new Error("Synthetic database failure");
  };

  const res = await invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 1);
});

test("Does not expose internal error information", async () => {
  enqueue = async () => {
    throw new Error("SYNTHETIC-PRIVATE-ERROR");
  };

  const res = await invoke();

  assert.equal(res.statusCode, 503);
  assert.equal(
    JSON.stringify(res.body).includes(
      "SYNTHETIC-PRIVATE-ERROR"
    ),
    false
  );
});

test("Waits for durable queue insertion before acknowledging", async () => {
  let release;
  let signalStarted;

  const started = new Promise(resolve => {
    signalStarted = resolve;
  });

  const waiting = new Promise(resolve => {
    release = resolve;
  });

  enqueue = async () => {
    signalStarted();
    await waiting;

    return { queueId: "1", duplicate: false };
  };

  const res = createResponse();

  const processing = handleDiditWebhook(
    createRequest(),
    res
  );

  try {
    await started;

    assert.equal(res.body, undefined);
  } finally {
    release();
    await processing;
  }

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { received: true });
});

"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { gzipSync } = require("node:zlib");
const { once } = require("node:events");

let server;
let baseUrl;
let calls = 0;
let globalErrors = 0;

// Isolate HTTP parsing from database and provider services.
const controllerPath = require.resolve(
  "../src/controllers/diditWebhookController"
);

require.cache[controllerPath] = {
  id: controllerPath,
  filename: controllerPath,
  loaded: true,
  exports: {
    async handleDiditWebhook(req, res) {
      calls++;

      return res.status(200).json({
        received: true,
        parsed: req.body,
      });
    },
  },
};

const router = require("../src/routes/diditWebhookRoutes");

before(async () => {
  const app = express();

  // Reproduce the existing middleware ordering.
  app.post(
    "/api/payments/webhook",
    express.raw({
      type: "application/json",
      limit: "256kb",
    }),
    (req, res) => {
      res.json({
        raw: Buffer.isBuffer(req.body),
      });
    }
  );

  app.use("/api/verifications/didit", router);

  app.use(express.json({ limit: "1mb" }));

  app.post("/api/test-json", (req, res) => {
    res.json({ parsed: req.body });
  });

  app.use((req, res) => {
    res.status(404).json({ message: "Not found." });
  });

  app.use((error, req, res, next) => {
    globalErrors++;
    res.status(error.status || 500).json({
      message: "Global error.",
    });
  });

  server = app.listen(0, "127.0.0.1");

  await once(server, "listening");

  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

async function send(body, options = {}) {
  return fetch(
    baseUrl + "/api/verifications/didit/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
      body,
    }
  );
}

test("Accepts valid JSON through the webhook route", async () => {
  const previous = calls;

  const response = await send(
    JSON.stringify({ status: "Approved" })
  );

  assert.equal(response.status, 200);
  assert.equal(calls, previous + 1);

  assert.deepEqual(await response.json(), {
    received: true,
    parsed: { status: "Approved" },
  });
});

test("Disables response caching", async () => {
  const response = await send("{}");

  assert.equal(
    response.headers.get("cache-control"),
    "no-store"
  );
});

test("Rejects unsupported content types", async () => {
  const previous = calls;

  const response = await send("test", {
    headers: { "Content-Type": "text/plain" },
  });

  assert.equal(response.status, 415);
  assert.equal(calls, previous);
});

test("Rejects malformed JSON", async () => {
  const previous = calls;

  const response = await send('{"invalid":');

  assert.equal(response.status, 400);
  assert.equal(calls, previous);
});

test("Rejects primitive JSON payloads", async () => {
  const previous = calls;

  const response = await send('"invalid"');

  assert.equal(response.status, 400);
  assert.equal(calls, previous);
});

test("Rejects payloads larger than 2 MB", async () => {
  const previous = calls;

  const response = await send(
    JSON.stringify({
      data: "x".repeat(2 * 1024 * 1024),
    })
  );

  assert.equal(response.status, 413);
  assert.equal(calls, previous);
});

test("Accepts payloads within dedicated size limit", async () => {
  const response = await send(
    JSON.stringify({
      data: "x".repeat(1100 * 1024),
    })
  );

  assert.equal(response.status, 200);
  await response.arrayBuffer();
});

test("Rejects compressed webhook requests", async () => {
  const previous = calls;

  const response = await send(
    gzipSync(Buffer.from("{}")),
    {
      headers: {
        "Content-Encoding": "gzip",
      },
    }
  );

  assert.equal(response.status, 415);
  assert.equal(calls, previous);
});

test("Rejects unsupported character encoding", async () => {
  const response = await send("{}", {
    headers: {
      "Content-Type":
        "application/json; charset=iso-8859-1",
    },
  });

  assert.equal(response.status, 415);
});

test("Does not expose malformed sensitive payloads", async () => {
  const response = await send(
    '{"document":"SYNTHETIC-PRIVATE-DATA"'
  );

  assert.equal(response.status, 400);

  const body = await response.text();

  assert.equal(
    body.includes("SYNTHETIC-PRIVATE-DATA"),
    false
  );
});

test("Parsing errors bypass the global error handler", async () => {
  const previous = globalErrors;

  const response = await send('{"invalid":');

  assert.equal(response.status, 400);
  assert.equal(globalErrors, previous);
});

test("GET requests do not invoke the webhook controller", async () => {
  const previous = calls;

  const response = await fetch(
    baseUrl + "/api/verifications/didit/webhook"
  );

  assert.equal(response.status, 404);
  assert.equal(calls, previous);
});

test("Preserves Stripe raw request-body parsing", async () => {
  const response = await fetch(
    baseUrl + "/api/payments/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: "{}",
    }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    raw: true,
  });
});

test("Preserves ordinary JSON request parsing", async () => {
  const response = await fetch(
    baseUrl + "/api/test-json",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: "test" }),
    }
  );

  assert.equal(response.status, 200);

  assert.deepEqual(await response.json(), {
    parsed: { message: "test" },
  });
});

test("Preserves the global 1 MB JSON limit", async () => {
  const response = await fetch(
    baseUrl + "/api/test-json",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: "x".repeat(1100 * 1024),
      }),
    }
  );

  assert.equal(response.status, 413);
});

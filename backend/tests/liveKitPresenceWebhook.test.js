"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createHash,
  createHmac
} = require("node:crypto");

const express = require("express");

const {
  WebhookReceiver
} = require("livekit-server-sdk");

const KEY = "local-presence-test-key";
const SECRET = "local-presence-test-secret";

const database = {
  async query() {
    throw new Error("Unexpected database query.");
  }
};

const attendanceCalls = [];

let attendanceFailure = false;

const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: database
};

const attendancePath = require.resolve(
  "../src/services/sessionAttendanceService"
);

require.cache[attendancePath] = {
  id: attendancePath,
  filename: attendancePath,
  loaded: true,
  exports: {
    attendanceEnabled() {
      return process.env.LIVEKIT_ATTENDANCE_ENABLED === "true";
    },

    async recordVerifiedAttendance(db, event) {
      assert.equal(db, database);

      attendanceCalls.push(event);

      if (attendanceFailure) {
        throw new Error("Simulated attendance failure.");
      }
    }
  }
};

const {
  createLiveKitWebhookRouter
} = require("../src/routes/liveKitWebhookRoutes");

function sign(body, {
  secret = SECRET,
  expiresAt = Math.floor(Date.now() / 1000) + 60
} = {}) {
  const encode = value =>
    Buffer.from(JSON.stringify(value)).toString("base64url");

  const header = encode({
    alg: "HS256",
    typ: "JWT"
  });

  const claims = encode({
    iss: KEY,
    exp: expiresAt,
    sha256: createHash("sha256")
      .update(body)
      .digest("base64")
  });

  const signature = createHmac("sha256", secret)
    .update(`${header}.${claims}`)
    .digest("base64url");

  return `${header}.${claims}.${signature}`;
}

function eventBody() {
  return JSON.stringify({
    event: "participant_joined",
    room: {
      name: "tulinkup-presence-test"
    },
    participant: {
      identity: "101",
      sid: "PA_test"
    },
    createdAt: String(Math.floor(Date.now() / 1000))
  });
}

async function setup(t, {
  presenceEnabled = true,
  attendanceEnabled = false
} = {}) {
  const previous = process.env.LIVEKIT_ATTENDANCE_ENABLED;

  process.env.LIVEKIT_ATTENDANCE_ENABLED =
    String(attendanceEnabled);

  attendanceCalls.length = 0;
  attendanceFailure = false;

  const calls = [];
  let presenceFailure = false;

  const presence = {
    async handleVerifiedEvent(event) {
      calls.push(event);

      if (presenceFailure) {
        throw new Error("Simulated presence failure.");
      }
    }
  };

  const app = express();

  app.use(
    "/webhook",
    createLiveKitWebhookRouter(
      database,
      new WebhookReceiver(KEY, SECRET),
      presenceEnabled ? presence : null
    )
  );

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(
      0,
      "127.0.0.1",
      () => resolve(listener)
    );

    listener.on("error", reject);
  });

  t.after(async () => {
    if (previous === undefined) {
      delete process.env.LIVEKIT_ATTENDANCE_ENABLED;
    } else {
      process.env.LIVEKIT_ATTENDANCE_ENABLED = previous;
    }

    await new Promise(resolve => server.close(resolve));
  });

  async function send({
    body = eventBody(),
    token = sign(body),
    contentType = "application/webhook+json"
  } = {}) {
    const headers = {
      "Content-Type": contentType
    };

    if (token !== null) {
      headers.Authorization = token;
    }

    return fetch(
      `http://127.0.0.1:${server.address().port}/webhook`,
      {
        method: "POST",
        headers,
        body
      }
    );
  }

  return {
    send,
    calls,
    failPresence() {
      presenceFailure = true;
    },
    failAttendance() {
      attendanceFailure = true;
    }
  };
}

test("valid signed webhook reaches presence service", async t => {
  const { send, calls } = await setup(t);

  const response = await send();

  assert.equal(response.status, 204);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].event, "participant_joined");
  assert.equal(attendanceCalls.length, 0);
});

test("missing signature is rejected", async t => {
  const { send, calls } = await setup(t);

  const response = await send({ token: null });

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("invalid signature is rejected", async t => {
  const { send, calls } = await setup(t);

  const body = eventBody();

  const response = await send({
    body,
    token: sign(body, { secret: "incorrect-secret" })
  });

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("tampered webhook body is rejected", async t => {
  const { send, calls } = await setup(t);

  const body = eventBody();
  const token = sign(body);

  const response = await send({
    body: body.replace("101", "999"),
    token
  });

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("expired signature is rejected", async t => {
  const { send, calls } = await setup(t);

  const body = eventBody();

  const response = await send({
    body,
    token: sign(body, {
      expiresAt: Math.floor(Date.now() / 1000) - 300
    })
  });

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("unsupported content type is rejected", async t => {
  const { send, calls } = await setup(t);

  const response = await send({
    contentType: "application/json"
  });

  assert.equal(response.status, 415);
  assert.equal(calls.length, 0);
});

test("oversized webhook body is rejected", async t => {
  const { send, calls } = await setup(t);

  const response = await send({
    body: "x".repeat(300 * 1024)
  });

  assert.equal(response.status, 413);
  assert.equal(calls.length, 0);
});

test("disabled attendance and presence return 404", async t => {
  const { send, calls } = await setup(t, {
    presenceEnabled: false,
    attendanceEnabled: false
  });

  const response = await send();

  assert.equal(response.status, 404);
  assert.equal(calls.length, 0);
  assert.equal(attendanceCalls.length, 0);
});

test("attendance operates independently of presence", async t => {
  const { send, calls } = await setup(t, {
    presenceEnabled: false,
    attendanceEnabled: true
  });

  const response = await send();

  assert.equal(response.status, 204);
  assert.equal(attendanceCalls.length, 1);
  assert.equal(calls.length, 0);
});

test("attendance and presence operate together", async t => {
  const { send, calls } = await setup(t, {
    presenceEnabled: true,
    attendanceEnabled: true
  });

  const response = await send();

  assert.equal(response.status, 204);
  assert.equal(attendanceCalls.length, 1);
  assert.equal(calls.length, 1);
});

test("presence failure returns retryable response", async t => {
  const { send, failPresence } = await setup(t);

  failPresence();

  const response = await send();

  assert.equal(response.status, 503);
});

test("attendance failure prevents subsequent presence processing", async t => {
  const { send, calls, failAttendance } = await setup(t, {
    presenceEnabled: true,
    attendanceEnabled: true
  });

  failAttendance();

  const response = await send();

  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test("webhook responses prevent caching", async t => {
  const { send } = await setup(t);

  const response = await send();

  assert.equal(
    response.headers.get("cache-control"),
    "no-store"
  );
});

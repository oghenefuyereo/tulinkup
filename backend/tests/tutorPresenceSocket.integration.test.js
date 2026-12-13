"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");

process.env.JWT_SECRET =
  "synthetic-tutor-presence-integration-test-secret";

const { io: createClient } = require(
  require.resolve("socket.io-client", {
    paths: [
      path.resolve(__dirname, "../../frontend")
    ]
  })
);

const accounts = new Map([
  ["1", {
    id: "1",
    role: "tutor",
    account_status: "active",
    session_version: 1,
    email_verified_at: "2026-01-01",
    password_reset_at: null
  }],
  ["2", {
    id: "2",
    role: "student",
    account_status: "active",
    session_version: 1,
    email_verified_at: "2026-01-01",
    password_reset_at: null
  }]
]);

// Never connect to the real database.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, params) {
      if (!sql.includes("FROM public.users")) {
        throw new Error("Unexpected test query.");
      }

      const account = accounts.get(String(params[0]));

      return {
        rows: account ? [{ ...account }] : [],
        rowCount: account ? 1 : 0
      };
    }
  }
};

const {
  initializeSocketServer
} = require("../src/realtime/socketServer");

const {
  createSocketTicket
} = require("../src/realtime/socketTicketService");

const {
  tutorPresenceService: presence
} = require("../src/services/tutorPresenceService");

const origin = "http://localhost:3000";

async function waitFor(predicate, timeout = 8000) {
  const deadline = Date.now() + timeout;

  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Presence transition timed out.");
    }

    await delay(25);
  }
}

test("authenticated Socket.IO tutor presence lifecycle", {
  timeout: 30000
}, async (t) => {
  const server = http.createServer();
  const io = initializeSocketServer(server, origin);
  const clients = [];

  t.after(async () => {
    for (const client of clients) {
      client.disconnect();
    }

    await new Promise(resolve => io.close(resolve));

    presence.dispose();
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const url =
    `http://127.0.0.1:${server.address().port}`;

  function ticket(userId, role) {
    return createSocketTicket({
      userId,
      role,
      sessionVersion: 1,
      sessionDigest: String(userId).padStart(64, "0"),
      sessionExpires: Math.floor(Date.now() / 1000) + 3600
    }).ticket;
  }

  function client(authTicket) {
    const socket = createClient(url, {
      path: "/socket.io",
      transports: ["websocket"],
      extraHeaders: {
        Origin: origin
      },
      auth: {
        ticket: authTicket
      },
      autoConnect: false,
      reconnection: false,
      forceNew: true,
      timeout: 3000
    });

    clients.push(socket);

    return socket;
  }

  async function connect(authTicket) {
    const socket = client(authTicket);

    await new Promise((resolve, reject) => {
      socket.once("realtime:ready", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });

    return socket;
  }

  await t.test("invalid tickets cannot create presence", async () => {
    const socket = client("invalid-ticket");

    const error = new Promise(resolve => {
      socket.once("connect_error", resolve);
    });

    socket.connect();

    assert.ok(await error);
    assert.equal(presence.getPresence("1"), "appointment");

    socket.disconnect();
  });

  await t.test("student connections do not create tutor presence", async () => {
    const student = await connect(ticket("2", "student"));

    assert.equal(presence.getPresence("2"), "appointment");

    student.disconnect();
  });

  const firstTicket = ticket("1", "tutor");
  let first;
  let second;

  await t.test("authenticated tutor becomes online", async () => {
    first = await connect(firstTicket);

    assert.equal(presence.getPresence("1"), "online");
  });

  await t.test("consumed tickets cannot be reused", async () => {
    const socket = client(firstTicket);

    const error = new Promise(resolve => {
      socket.once("connect_error", resolve);
    });

    socket.connect();

    assert.ok(await error);
    assert.equal(presence.getPresence("1"), "online");

    socket.disconnect();
  });

  await t.test("second device preserves online presence", async () => {
    second = await connect(ticket("1", "tutor"));

    assert.equal(presence.getPresence("1"), "online");
  });

  await t.test("closing one device preserves online status", async () => {
    const socketId = first.id;

    first.disconnect();

    await waitFor(() => !io.sockets.sockets.has(socketId));

    assert.equal(presence.getPresence("1"), "online");
  });

  await t.test("final disconnect applies offline grace period", async () => {
    const socketId = second.id;

    second.disconnect();

    await waitFor(() => !io.sockets.sockets.has(socketId));

    assert.equal(presence.getPresence("1"), "online");

    await waitFor(
      () => presence.getPresence("1") === "appointment"
    );

    assert.equal(presence.getPresence("1"), "appointment");
  });

  await t.test("reconnecting restores online status", async () => {
    const socket = await connect(ticket("1", "tutor"));

    assert.equal(presence.getPresence("1"), "online");

    socket.disconnect();
  });
});

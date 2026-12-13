"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const {
  setTimeout: delay
} = require("node:timers/promises");

process.env.JWT_SECRET =
  "synthetic-public-presence-server-test-secret";

const { io: createClient } = require(
  require.resolve("socket.io-client", {
    paths: [
      path.resolve(__dirname, "../../frontend")
    ]
  })
);

const revokedSessions = new Set();

let tutorApproved = true;

const account = {
  id: "101",
  role: "tutor",
  account_status: "active",
  session_version: 1,
  email_verified_at: "2026-01-01",
  password_reset_at: null
};

// Never access the real database.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(query, params) {
      if (typeof query === "object") {
        assert.match(
          query.text,
          /tp\.approval_status = 'approved'/
        );

        return {
          rows: query.values[0].includes("101") &&
            tutorApproved &&
            account.account_status === "active"
            ? [{ user_id: "101" }]
            : []
        };
      }

      assert.match(query, /FROM public.users/);

      return {
        rows: String(params[0]) === "101"
          ? [{
              ...account,
              session_revoked: revokedSessions.has(params[1])
            }]
          : []
      };
    }
  }
};

const {
  initializeSocketServer,
  disconnectAuthSession,
  notifyTutorEligibilityChanged,
  refreshAccountConnections
} = require("../src/realtime/socketServer");

const {
  createSocketTicket
} = require("../src/realtime/socketTicketService");

const {
  tutorPresenceService: presence
} = require("../src/services/tutorPresenceService");

const origin = "http://localhost:3000";

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, handler);

      reject(new Error(
        `Timed out waiting for ${event}`
      ));
    }, 3000);

    function handler(value) {
      clearTimeout(timeout);

      resolve(value);
    }

    socket.once(event, handler);
  });
}

async function subscribe(socket, tutorIds) {
  const snapshot = nextEvent(
    socket,
    "presence:snapshot"
  );

  const result = await new Promise(
    (resolve, reject) => {
      socket.timeout(2000).emit(
        "presence:subscribe",
        { tutorIds },
        (error, response) => {
          if (error) {
            reject(error);
          } else {
            resolve(response);
          }
        }
      );
    }
  );

  assert.equal(result.success, true);

  return await snapshot;
}

test("actual TuLinkUp public and private namespace isolation", {
  timeout: 30000
}, async t => {
  const server = http.createServer();

  const io = initializeSocketServer(
    server,
    origin,
    {
      publicPresenceEnabled: true
    }
  );

  const clients = [];

  t.after(async () => {
    for (const socket of clients) {
      socket.disconnect();
    }

    await new Promise(resolve => io.close(resolve));

    presence.dispose();
  });

  server.listen(0, "127.0.0.1");

  await once(server, "listening");

  const url =
    `http://127.0.0.1:${server.address().port}`;

  function createSocket(
    namespace,
    auth = {},
    requestOrigin = origin
  ) {
    const socket = createClient(
      `${url}${namespace}`,
      {
        path: "/socket.io",
        transports: ["websocket"],
        extraHeaders: {
          Origin: requestOrigin
        },
        auth,
        autoConnect: false,
        reconnection: false,
        forceNew: true,
        timeout: 2000
      }
    );

    clients.push(socket);

    return socket;
  }

  let guest;
  let tutor;

  await t.test(
    "public guests connect without authentication",
    async () => {
      guest = createSocket("/presence");

      const connected = nextEvent(guest, "connect");

      guest.connect();

      await connected;

      assert.equal(guest.connected, true);

      assert.deepEqual(
        await subscribe(guest, ["101", "999"]),
        {
          statuses: {
            "101": "appointment"
          }
        }
      );
    }
  );

  await t.test(
    "public namespace rejects unapproved origins",
    async () => {
      const socket = createSocket(
        "/presence",
        {},
        "https://unapproved.example"
      );

      const rejected = nextEvent(
        socket,
        "connect_error"
      );

      socket.connect();

      assert.ok(await rejected);

      assert.equal(socket.connected, false);
    }
  );

  await t.test(
    "actual private namespace rejects guests",
    async () => {
      const socket = createSocket("/");

      const rejected = nextEvent(
        socket,
        "connect_error"
      );

      socket.connect();

      const error = await rejected;

      assert.equal(
        error.data?.code,
        "AUTH_REQUIRED"
      );
    }
  );

  await t.test(
    "actual tutor authentication broadcasts online status",
    async () => {
      const ticket = createSocketTicket({
        userId: "101",
        role: "tutor",
        sessionVersion: 1,
        sessionDigest: "a".repeat(64),
        sessionExpires: Math.floor(Date.now() / 1000) + 3600
      }).ticket;

      tutor = createSocket("/", { ticket });

      const ready = nextEvent(
        tutor,
        "realtime:ready"
      );

      const update = nextEvent(
        guest,
        "presence:updated"
      );

      tutor.connect();

      await ready;

      assert.deepEqual(await update, {
        tutorId: "101",
        presenceStatus: "online"
      });

      assert.equal(
        presence.getPresence("101"),
        "online"
      );
    }
  );

  await t.test(
    "private user room events never reach public guests",
    async () => {
      const received = [];

      guest.on("test:private", event => {
        received.push(event);
      });

      const privateEvent = nextEvent(
        tutor,
        "test:private"
      );

      io.to("user:101").emit("test:private", {
        confidential: true
      });

      assert.deepEqual(await privateEvent, {
        confidential: true
      });

      await delay(100);

      assert.deepEqual(received, []);
    }
  );

  await t.test(
    "public namespace cannot register tutor presence",
    async () => {
      guest.emit("presence:updated", {
        tutorId: "999",
        presenceStatus: "online"
      });

      await delay(100);

      assert.equal(
        presence.getPresence("999"),
        "appointment"
      );
    }
  );

  await t.test(
    "public disconnect preserves the private connection",
    async () => {
      const publicSocket =
        tutor.io.socket("/presence");

      clients.push(publicSocket);

      const connected = nextEvent(
        publicSocket,
        "connect"
      );

      publicSocket.connect();

      await connected;

      await subscribe(publicSocket, ["101"]);

      publicSocket.disconnect();

      await delay(100);

      assert.equal(tutor.connected, true);

      assert.equal(
        presence.getPresence("101"),
        "online"
      );
    }
  );

  await t.test(
    "real authenticated tutor disconnect broadcasts appointment",
    async () => {
      const update = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          guest.off("presence:updated", handler);

          reject(new Error(
            "Offline grace period did not complete."
          ));
        }, 8000);

        function handler(event) {
          if (
            event.tutorId === "101" &&
            event.presenceStatus === "appointment"
          ) {
            clearTimeout(timeout);

            guest.off("presence:updated", handler);

            resolve(event);
          }
        }

        guest.on("presence:updated", handler);
      });

      tutor.disconnect();

      assert.deepEqual(await update, {
        tutorId: "101",
        presenceStatus: "appointment"
      });
    }
  );

  function sessionTicket(digest, expiresIn = 3600) {
    return createSocketTicket({
      userId: "101",
      role: "tutor",
      sessionVersion: account.session_version,
      sessionDigest: digest,
      sessionExpires:
        Math.floor(Date.now() / 1000) + expiresIn
    }).ticket;
  }

  async function connectSession(digest, expiresIn) {
    const socket = createSocket("/", {
      ticket: sessionTicket(digest, expiresIn)
    });

    const ready = nextEvent(
      socket,
      "realtime:ready"
    );

    socket.connect();

    await ready;

    return socket;
  }

  await t.test(
    "ticket requires valid authentication session claims",
    () => {
      assert.throws(() =>
        createSocketTicket({
          userId: "101",
          role: "tutor",
          sessionVersion: 1
        })
      );

      assert.throws(() =>
        sessionTicket("b".repeat(64), -1)
      );
    }
  );

  await t.test(
    "revoked login preserves another valid login",
    async () => {
      const firstDigest = "c".repeat(64);
      const secondDigest = "d".repeat(64);

      const first = await connectSession(firstDigest);
      const second = await connectSession(secondDigest);

      const firstDisconnected = nextEvent(
        first,
        "disconnect"
      );

      revokedSessions.add(firstDigest);

      disconnectAuthSession("101", firstDigest);

      await firstDisconnected;

      assert.equal(first.connected, false);
      assert.equal(second.connected, true);

      assert.equal(
        presence.getPresence("101"),
        "online"
      );

      const secondDisconnected = nextEvent(
        second,
        "disconnect"
      );

      revokedSessions.add(secondDigest);

      disconnectAuthSession("101", secondDigest);

      await secondDisconnected;

      assert.equal(
        presence.getPresence("101"),
        "appointment"
      );
    }
  );

  await t.test(
    "revoked authentication session cannot reconnect",
    async () => {
      const socket = createSocket("/", {
        ticket: sessionTicket("c".repeat(64))
      });

      const rejected = nextEvent(
        socket,
        "connect_error"
      );

      socket.connect();

      const error = await rejected;

      assert.equal(
        error.data?.code,
        "AUTH_REQUIRED"
      );

      assert.equal(socket.connected, false);
    }
  );

  await t.test(
    "socket stops when its authentication session expires",
    async () => {
      const socket = await connectSession(
        "e".repeat(64),
        2
      );

      assert.equal(
        presence.getPresence("101"),
        "online"
      );

      await nextEvent(socket, "disconnect");

      assert.equal(socket.connected, false);

      assert.equal(
        presence.getPresence("101"),
        "appointment"
      );
    }
  );

  await t.test(
    "approval withdrawal preserves private authentication",
    async () => {
      const digest = "f".repeat(64);
      const socket = await connectSession(digest);

      await subscribe(guest, ["101"]);

      const removed = nextEvent(
        guest,
        "presence:snapshot"
      );

      tutorApproved = false;

      notifyTutorEligibilityChanged("101");

      assert.deepEqual(
        await removed,
        { statuses: {} }
      );

      assert.equal(socket.connected, true);

      assert.deepEqual(
        await subscribe(guest, ["101"]),
        { statuses: {} }
      );

      tutorApproved = true;

      notifyTutorEligibilityChanged("101");

      assert.deepEqual(
        await subscribe(guest, ["101"]),
        {
          statuses: {
            "101": "online"
          }
        }
      );

      const disconnected = nextEvent(
        socket,
        "disconnect"
      );

      disconnectAuthSession("101", digest);

      await disconnected;
    }
  );

  await t.test(
    "account version refresh preserves newer valid sessions",
    async () => {
      const older = await connectSession(
        "1".repeat(64)
      );

      account.session_version++;

      const newer = await connectSession(
        "2".repeat(64)
      );

      const disconnected = nextEvent(
        older,
        "disconnect"
      );

      await refreshAccountConnections("101");

      await disconnected;

      assert.equal(older.connected, false);
      assert.equal(newer.connected, true);

      assert.equal(
        presence.getPresence("101"),
        "online"
      );

      const closed = nextEvent(newer, "disconnect");

      disconnectAuthSession(
        "101",
        "2".repeat(64)
      );

      await closed;
    }
  );

  await t.test(
    "suspension removes public presence and private connections",
    async () => {
      const socket = await connectSession(
        "3".repeat(64)
      );

      await subscribe(guest, ["101"]);

      const removed = nextEvent(
        guest,
        "presence:snapshot"
      );

      const disconnected = nextEvent(
        socket,
        "disconnect"
      );

      account.account_status = "suspended";
      account.session_version++;

      await refreshAccountConnections("101", {
        invalidatePublic: true
      });

      assert.deepEqual(
        await removed,
        { statuses: {} }
      );

      await disconnected;

      assert.equal(socket.connected, false);

      assert.equal(
        presence.getPresence("101"),
        "appointment"
      );

      assert.deepEqual(
        await subscribe(guest, ["101"]),
        { statuses: {} }
      );

      const rejectedSocket = createSocket("/", {
        ticket: sessionTicket("4".repeat(64))
      });

      const rejected = nextEvent(
        rejectedSocket,
        "connect_error"
      );

      rejectedSocket.connect();

      assert.equal(
        (await rejected).data?.code,
        "AUTH_REQUIRED"
      );
    }
  );
});

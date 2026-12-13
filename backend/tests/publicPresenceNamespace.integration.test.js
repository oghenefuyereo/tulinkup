"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const {
  setTimeout: delay
} = require("node:timers/promises");

const { Server } = require("socket.io");

const { io: createClient } = require(
  require.resolve("socket.io-client", {
    paths: [
      path.resolve(__dirname, "../../frontend")
    ]
  })
);

// Prevent access to the real database.
const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query() {
      throw new Error("Unexpected real database access.");
    }
  }
};

const {
  createTutorPresenceService
} = require("../src/services/tutorPresenceService");

const {
  registerPublicPresenceNamespace
} = require("../src/realtime/publicPresenceNamespace");

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, handler);

      reject(new Error(
        `Timed out waiting for ${event}`
      ));
    }, 2000);

    function handler(value) {
      clearTimeout(timeout);

      resolve(value);
    }

    socket.once(event, handler);
  });
}

async function fixture(
  t,
  {
    limits = {},
    beforeQuery = null
  } = {}
) {
  const server = http.createServer();

  const io = new Server(server, {
    serveClient: false
  });

  const eligible = new Set(["101", "102"]);
  const clients = [];

  let databaseUnavailable = false;
  let queryCount = 0;

  const database = {
    async query(config) {
      queryCount++;

      if (beforeQuery) {
        await beforeQuery();
      }

      if (databaseUnavailable) {
        throw new Error("Database unavailable.");
      }

      return {
        rows: config.values[0]
          .filter(id => eligible.has(id))
          .map(id => ({ user_id: id }))
      };
    }
  };

  const presence = createTutorPresenceService({
    disconnectGraceMs: 0
  });

  // Simulate the private namespace authentication
  // boundary without using production credentials.
  io.use((socket, next) => {
    next(new Error("AUTH_REQUIRED"));
  });

  const registration =
    registerPublicPresenceNamespace(io, {
      database,
      presence,
      limits
    });

  t.after(async () => {
    for (const socket of clients) {
      socket.disconnect();
    }

    registration.dispose();

    await new Promise(resolve => io.close(resolve));

    presence.dispose();
  });

  server.listen(0, "127.0.0.1");

  await once(server, "listening");

  const url =
    `http://127.0.0.1:${server.address().port}`;

  function createSocket(namespace = "/presence") {
    const socket = createClient(
      `${url}${namespace}`,
      {
        transports: ["websocket"],
        autoConnect: false,
        reconnection: false,
        forceNew: true,
        timeout: 2000
      }
    );

    clients.push(socket);

    return socket;
  }

  async function connect() {
    const socket = createSocket();

    const connected = nextEvent(socket, "connect");

    socket.connect();

    await connected;

    return socket;
  }

  async function request(socket, payload) {
    return await new Promise((resolve, reject) => {
      socket.timeout(2000).emit(
        "presence:subscribe",
        payload,
        (error, result) => {
          if (error) {
            reject(error);
          } else {
            resolve(result);
          }
        }
      );
    });
  }

  async function subscribe(socket, tutorIds) {
    const snapshot = nextEvent(
      socket,
      "presence:snapshot"
    );

    const result = await request(socket, {
      tutorIds
    });

    assert.equal(result.success, true);

    return await snapshot;
  }

  return {
    presence,
    eligible,
    registration,
    connect,
    createSocket,
    request,
    subscribe,
    queryCount: () => queryCount,
    disableDatabase: () => {
      databaseUnavailable = true;
    }
  };
}

test("guests receive approved tutor snapshots", async t => {
  const f = await fixture(t);

  f.presence.connectSocket("101", "socket-101");
  f.presence.joinSession("102", "room-102", "sid-102");

  const guest = await f.connect();

  assert.deepEqual(
    await f.subscribe(guest, ["101", "102", "999"]),
    {
      statuses: {
        "101": "online",
        "102": "in_session"
      }
    }
  );
});

test("offline approved tutors are by appointment", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  assert.deepEqual(
    await f.subscribe(guest, ["101"]),
    {
      statuses: {
        "101": "appointment"
      }
    }
  );
});

test("guests cannot connect to private namespace", async t => {
  const f = await fixture(t);

  const socket = f.createSocket("/");

  const rejected = nextEvent(socket, "connect_error");

  socket.connect();

  assert.match(
    (await rejected).message,
    /AUTH_REQUIRED/
  );

  assert.equal(socket.connected, false);
});

test("tutor login generates a public update", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  const updated = nextEvent(
    guest,
    "presence:updated"
  );

  f.presence.connectSocket("101", "socket-101");

  assert.deepEqual(await updated, {
    tutorId: "101",
    presenceStatus: "online"
  });
});

test("classroom status takes priority over online", async t => {
  const f = await fixture(t);

  f.presence.connectSocket("101", "socket-101");

  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  const joined = nextEvent(guest, "presence:updated");

  f.presence.joinSession("101", "room-101", "sid-101");

  assert.deepEqual(await joined, {
    tutorId: "101",
    presenceStatus: "in_session"
  });

  const finished = nextEvent(
    guest,
    "presence:updated"
  );

  f.presence.finishRoom("room-101");

  assert.deepEqual(await finished, {
    tutorId: "101",
    presenceStatus: "online"
  });
});

test("tutor logout restores appointment", async t => {
  const f = await fixture(t);

  f.presence.connectSocket("101", "socket-101");

  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  const updated = nextEvent(
    guest,
    "presence:updated"
  );

  f.presence.disconnectSocket("101", "socket-101");

  assert.deepEqual(await updated, {
    tutorId: "101",
    presenceStatus: "appointment"
  });
});

test("subscriptions remain isolated between guests", async t => {
  const f = await fixture(t);

  const first = await f.connect();
  const second = await f.connect();

  await f.subscribe(first, ["101"]);
  await f.subscribe(second, ["102"]);

  const received = [];

  second.on("presence:updated", event => {
    received.push(event);
  });

  const updated = nextEvent(
    first,
    "presence:updated"
  );

  f.presence.connectSocket("101", "socket-101");

  assert.equal(
    (await updated).tutorId,
    "101"
  );

  await delay(100);

  assert.deepEqual(received, []);
});

test("replacement subscriptions remove old tutors", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  assert.deepEqual(
    await f.subscribe(guest, ["102"]),
    {
      statuses: {
        "102": "appointment"
      }
    }
  );

  const before = f.queryCount();

  f.presence.connectSocket("101", "socket-101");

  await delay(100);

  assert.equal(f.queryCount(), before);
});

test("empty subscriptions release all tutor subscriptions", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  assert.deepEqual(
    await f.subscribe(guest, []),
    { statuses: {} }
  );

  const before = f.queryCount();

  f.presence.connectSocket("101", "socket-101");

  await delay(100);

  assert.equal(f.queryCount(), before);
});

test("clients cannot control tutor presence", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  const response = await f.request(guest, {
    tutorIds: ["101"],
    presenceStatus: "online"
  });

  assert.deepEqual(response, {
    success: false,
    code: "INVALID_SUBSCRIPTION"
  });

  guest.emit("presence:updated", {
    tutorId: "101",
    presenceStatus: "in_session"
  });

  await delay(100);

  assert.equal(
    f.presence.getPresence("101"),
    "appointment"
  );
});

test("ineligible tutors are removed before broadcasting", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  f.eligible.delete("101");

  const snapshot = nextEvent(
    guest,
    "presence:snapshot"
  );

  f.presence.connectSocket("101", "socket-101");

  assert.deepEqual(
    await snapshot,
    { statuses: {} }
  );
});

test("database failure prevents public status disclosure", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  f.disableDatabase();

  const response = await f.request(guest, {
    tutorIds: ["101"]
  });

  assert.deepEqual(response, {
    success: false,
    code: "PRESENCE_UNAVAILABLE"
  });
});

test("public subscription rate limits are enforced", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  for (let index = 0; index < 12; index++) {
    const result = await f.request(guest, {
      tutorIds: []
    });

    assert.equal(result.success, true);
  }

  assert.deepEqual(
    await f.request(guest, { tutorIds: [] }),
    {
      success: false,
      code: "RATE_LIMITED"
    }
  );
});

test("guest reconnect obtains current server presence", async t => {
  const f = await fixture(t);

  const first = await f.connect();

  await f.subscribe(first, ["101"]);

  first.disconnect();

  f.presence.connectSocket("101", "socket-101");

  const second = await f.connect();

  assert.deepEqual(
    await f.subscribe(second, ["101"]),
    {
      statuses: {
        "101": "online"
      }
    }
  );
});


test("public connection capacity is enforced", async t => {
  const f = await fixture(t, {
    limits: {
      maxConnections: 1
    }
  });

  const first = await f.connect();

  const second = f.createSocket();

  const rejected = nextEvent(
    second,
    "connect_error"
  );

  second.connect();

  const error = await rejected;

  assert.equal(
    error.data?.code,
    "PUBLIC_PRESENCE_LIMIT"
  );

  assert.equal(first.connected, true);
  assert.equal(second.connected, false);
});

test("connection attempt limits survive guest reconnections", async t => {
  const f = await fixture(t, {
    limits: {
      maxConnectionAttempts: 2
    }
  });

  const first = await f.connect();

  first.disconnect();

  const second = await f.connect();

  second.disconnect();

  const third = f.createSocket();

  const rejected = nextEvent(
    third,
    "connect_error"
  );

  third.connect();

  assert.equal(
    (await rejected).data?.code,
    "PUBLIC_PRESENCE_LIMIT"
  );
});

test("database query limits are shared across guests", async t => {
  const f = await fixture(t, {
    limits: {
      maxQueryRequests: 2
    }
  });

  const first = await f.connect();
  const second = await f.connect();

  await f.subscribe(first, ["101"]);
  await f.subscribe(second, ["102"]);

  first.disconnect();

  const third = await f.connect();

  assert.deepEqual(
    await f.request(third, {
      tutorIds: ["101"]
    }),
    {
      success: false,
      code: "PRESENCE_UNAVAILABLE"
    }
  );

  assert.equal(f.queryCount(), 2);
});

test("concurrent database queries remain bounded", async t => {
  let signalStarted;
  let releaseQuery;

  const started = new Promise(resolve => {
    signalStarted = resolve;
  });

  const gate = new Promise(resolve => {
    releaseQuery = resolve;
  });

  const f = await fixture(t, {
    limits: {
      maxConcurrentQueries: 1
    },
    beforeQuery: async () => {
      signalStarted();

      await gate;
    }
  });

  const first = await f.connect();
  const second = await f.connect();

  const pending = f.request(first, {
    tutorIds: ["101"]
  });

  try {
    await started;

    assert.deepEqual(
      await f.request(second, {
        tutorIds: ["102"]
      }),
      {
        success: false,
        code: "PRESENCE_UNAVAILABLE"
      }
    );

    assert.equal(f.queryCount(), 1);
  } finally {
    releaseQuery();
  }

  assert.deepEqual(await pending, {
    success: true
  });
});

test("expired subscriptions stop receiving updates", async t => {
  const f = await fixture(t, {
    limits: {
      subscriptionLifetimeMs: 500
    }
  });

  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  const expired = nextEvent(
    guest,
    "presence:snapshot"
  );

  assert.deepEqual(
    await expired,
    { statuses: {} }
  );

  const before = f.queryCount();

  f.presence.connectSocket(
    "101",
    "socket-101"
  );

  await delay(100);

  assert.equal(f.queryCount(), before);
});

test("eligibility database failure removes existing subscriptions", async t => {
  const f = await fixture(t);
  const guest = await f.connect();

  await f.subscribe(guest, ["101"]);

  f.disableDatabase();

  const snapshot = nextEvent(
    guest,
    "presence:snapshot"
  );

  f.presence.connectSocket(
    "101",
    "socket-101"
  );

  assert.deepEqual(
    await snapshot,
    { statuses: {} }
  );
});

test("disposed namespace rejects new connections", async t => {
  const f = await fixture(t);

  await f.connect();

  f.registration.dispose();

  const socket = f.createSocket();

  const rejected = nextEvent(
    socket,
    "connect_error"
  );

  socket.connect();

  assert.match(
    (await rejected).message,
    /Presence unavailable/
  );

  assert.equal(socket.connected, false);
});


test("eligibility invalidation cancels pending stale subscriptions", async t => {
  let signalStarted;
  let releaseQuery;

  const started = new Promise(resolve => {
    signalStarted = resolve;
  });

  const gate = new Promise(resolve => {
    releaseQuery = resolve;
  });

  const f = await fixture(t, {
    beforeQuery: async () => {
      signalStarted();

      await gate;
    }
  });

  const guest = await f.connect();

  const pending = f.request(guest, {
    tutorIds: ["101"]
  });

  try {
    await started;

    // Simulate a committed eligibility change while an
    // earlier database authorization result is pending.
    f.registration.invalidateTutor("101");
  } finally {
    releaseQuery();
  }

  assert.deepEqual(await pending, {
    success: false,
    code: "PRESENCE_UNAVAILABLE"
  });
});

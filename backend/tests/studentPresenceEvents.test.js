"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const {
  createStudentPresenceService
} = require("../src/services/studentPresenceService");

const {
  EVENTS,
  registerStudentPresenceEvents
} = require("../src/realtime/studentPresenceEvents");

const {
  notifyStudentPresencePreferenceChanged
} = require("../src/realtime/studentPresencePrivacyEvents");

class FakeSocket extends EventEmitter {
  connected = true;
  snapshots = [];

  data = {
    user: {
      userId: "12",
      role: "tutor"
    }
  };

  emit(event, ...args) {
    if (event === EVENTS.SNAPSHOT) {
      this.snapshots.push(args[0]);
    }

    return super.emit(event, ...args);
  }

  disconnect() {
    this.connected = false;
    super.emit("disconnect");
  }
}

function setup(t, lookup, role = "tutor") {
  const socket = new FakeSocket();
  socket.data.user.role = role;

  const presence = createStudentPresenceService({
    disconnectGraceMs: 0
  });

  registerStudentPresenceEvents(socket, {
    presence,
    access: {
      getAuthorizedStudent: lookup
    }
  });

  t.after(() => {
    socket.disconnect();
    presence.dispose();
  });

  return { socket, presence };
}

function subscribe(socket, conversationId) {
  let result;

  socket.emit(
    EVENTS.SUBSCRIBE,
    { conversationId },
    response => {
      result = response;
    }
  );

  return result;
}

function waitFor(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(EVENTS.SNAPSHOT, listener);
      reject(new Error("Expected snapshot was not received."));
    }, 3000);

    function listener(snapshot) {
      if (!predicate(snapshot)) return;

      clearTimeout(timeout);
      socket.off(EVENTS.SNAPSHOT, listener);
      resolve(snapshot);
    }

    socket.on(EVENTS.SNAPSHOT, listener);
  });
}

test("authorized tutors receive only private status", async t => {
  const { socket, presence } = setup(t, async () => "9");

  presence.connectSocket("9", "student-tab");

  const expected = waitFor(
    socket,
    snapshot => snapshot.presenceStatus === "online"
  );

  assert.deepEqual(
    subscribe(socket, "5"),
    { success: true }
  );

  assert.deepEqual(await expected, {
    conversationId: "5",
    presenceStatus: "online"
  });
});

test("student departures update authorized conversations", async t => {
  const { socket, presence } = setup(t, async () => "9");

  presence.connectSocket("9", "student-tab");

  const online = waitFor(
    socket,
    snapshot => snapshot.presenceStatus === "online"
  );

  subscribe(socket, "5");

  await online;

  const offline = waitFor(
    socket,
    snapshot => snapshot.presenceStatus === "offline"
  );

  presence.disconnectSocket("9", "student-tab");

  await offline;
});

test("disabling student sharing immediately hides status", async t => {
  let allowed = true;

  const { socket, presence } = setup(
    t,
    async () => allowed ? "9" : null
  );

  presence.connectSocket("9", "student-tab");

  const online = waitFor(
    socket,
    snapshot => snapshot.presenceStatus === "online"
  );

  subscribe(socket, "5");

  await online;

  allowed = false;

  notifyStudentPresencePreferenceChanged("9");

  assert.deepEqual(socket.snapshots.at(-1), {
    conversationId: "5",
    presenceStatus: null
  });
});

test("unauthorized conversations never reveal status", async t => {
  const { socket, presence } = setup(t, async () => null);

  presence.connectSocket("9", "student-tab");

  subscribe(socket, "5");

  await new Promise(resolve => setTimeout(resolve, 50));

  assert.ok(socket.snapshots.length > 0);
  assert.ok(socket.snapshots.every(
    snapshot => snapshot.presenceStatus === null
  ));
});

test("non-tutors cannot subscribe to student presence", t => {
  const { socket } = setup(
    t,
    async () => assert.fail("Unauthorized query"),
    "student"
  );

  assert.equal(
    socket.listenerCount(EVENTS.SUBSCRIBE),
    0
  );
});

test("malformed conversation IDs are rejected", t => {
  const { socket } = setup(
    t,
    async () => assert.fail("Invalid query")
  );

  assert.deepEqual(
    subscribe(socket, "5 OR 1=1"),
    { success: false }
  );

  assert.equal(socket.snapshots.length, 0);
});

test("database errors fail closed", async t => {
  const { socket } = setup(t, async () => {
    throw new Error("Database unavailable");
  });

  subscribe(socket, "5");

  await new Promise(resolve => setTimeout(resolve, 50));

  assert.ok(socket.snapshots.every(
    snapshot => snapshot.presenceStatus === null
  ));
});

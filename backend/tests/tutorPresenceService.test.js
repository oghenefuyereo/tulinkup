"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  PRESENCE,
  createTutorPresenceService,
} = require("../src/services/tutorPresenceService");

function setup(t, options = {}) {
  const service = createTutorPresenceService({
    disconnectGraceMs: 0,
    ...options,
  });

  t.after(() => service.dispose());

  return service;
}

test("unknown tutor defaults to appointment", (t) => {
  const service = setup(t);

  assert.equal(
    service.getPresence(1),
    PRESENCE.APPOINTMENT
  );
});

test("authenticated socket makes tutor online", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");

  assert.equal(service.getPresence(1), "online");
});

test("multiple sockets preserve online status", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.connectSocket(1, "socket-b");
  service.disconnectSocket(1, "socket-a");

  assert.equal(service.getPresence(1), "online");

  service.disconnectSocket(1, "socket-b");

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("duplicate socket events are idempotent", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.connectSocket(1, "socket-a");
  service.disconnectSocket(1, "socket-a");
  service.disconnectSocket(1, "socket-a");

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("classroom participation has priority", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.joinSession(1, "room-a", "participant-a");

  assert.equal(service.getPresence(1), "in_session");

  service.leaveSession(1, "room-a", "participant-a");

  assert.equal(service.getPresence(1), "online");
});

test("classroom remains active without socket", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.joinSession(1, "room-a", "participant-a");
  service.disconnectSocket(1, "socket-a");

  assert.equal(service.getPresence(1), "in_session");

  service.finishRoom("room-a");

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("multiple rooms preserve session status", (t) => {
  const service = setup(t);

  service.joinSession(1, "room-a", "participant-a");
  service.joinSession(1, "room-b", "participant-b");
  service.finishRoom("room-a");

  assert.equal(service.getPresence(1), "in_session");

  service.finishRoom("room-b");

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("old participant departure preserves new participant", (t) => {
  const service = setup(t);

  service.joinSession(1, "room-a", "old-participant");
  service.joinSession(1, "room-a", "new-participant");
  service.leaveSession(1, "room-a", "old-participant");

  assert.equal(service.getPresence(1), "in_session");
});

test("duplicate classroom events are idempotent", (t) => {
  const service = setup(t);

  service.joinSession(1, "room-a", "participant-a");
  service.joinSession(1, "room-a", "participant-a");
  service.leaveSession(1, "room-a", "participant-a");
  service.leaveSession(1, "room-a", "participant-a");

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("reconnection cancels offline transition", (t) => {
  const pending = new Set();

  const service = setup(t, {
    disconnectGraceMs: 5000,
    schedule(callback) {
      pending.add(callback);
      return callback;
    },
    cancel(callback) {
      pending.delete(callback);
    },
  });

  service.connectSocket(1, "socket-a");
  service.disconnectSocket(1, "socket-a");

  assert.equal(service.getPresence(1), "online");
  assert.equal(pending.size, 1);

  service.connectSocket(1, "socket-b");

  assert.equal(pending.size, 0);
  assert.equal(service.getPresence(1), "online");
});

test("grace expiration makes tutor offline", (t) => {
  let expire;

  const service = setup(t, {
    disconnectGraceMs: 5000,
    schedule(callback) {
      expire = callback;
      return callback;
    },
    cancel() {},
  });

  service.connectSocket(1, "socket-a");
  service.disconnectSocket(1, "socket-a");

  assert.equal(service.getPresence(1), "online");

  expire();

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("revocation clears socket and classroom state", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.joinSession(1, "room-a", "participant-a");
  service.revokeTutor(1);

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("batch lookup returns correct statuses", (t) => {
  const service = setup(t);

  service.connectSocket(1, "socket-a");
  service.joinSession(2, "room-a", "participant-a");

  assert.deepEqual(
    service.getBatchPresence([1, 2, 3]),
    {
      "1": "online",
      "2": "in_session",
      "3": "appointment",
    }
  );
});

test("only effective status changes emit events", (t) => {
  const service = setup(t);
  const events = [];

  service.subscribe((event) => events.push(event));

  service.connectSocket(1, "socket-a");
  service.connectSocket(1, "socket-b");
  service.disconnectSocket(1, "socket-a");
  service.disconnectSocket(1, "socket-b");

  assert.deepEqual(events, [
    {
      tutorId: "1",
      presenceStatus: "online",
    },
    {
      tutorId: "1",
      presenceStatus: "appointment",
    },
  ]);
});

test("subscriber failure does not interrupt updates", (t) => {
  const service = setup(t);
  const events = [];

  service.subscribe(() => {
    throw new Error("Subscriber failed");
  });

  service.subscribe((event) => events.push(event));

  service.connectSocket(1, "socket-a");

  assert.equal(events.length, 1);
  assert.equal(service.getPresence(1), "online");
});

test("authoritative reconciliation replaces stale rooms", (t) => {
  const service = setup(t);

  service.joinSession(1, "old-room", "participant-a");

  service.replaceSessions(1, [
    {
      roomId: "new-room",
      participantId: "participant-b",
    },
  ]);

  service.finishRoom("old-room");

  assert.equal(service.getPresence(1), "in_session");

  service.replaceSessions(1, []);

  assert.equal(
    service.getPresence(1),
    "appointment"
  );
});

test("invalid identifiers are rejected", (t) => {
  const service = setup(t);

  for (const value of [
    0,
    -1,
    null,
    "abc",
    "01",
    "9223372036854775808",
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () => service.getPresence(value),
      TypeError
    );
  }

  assert.throws(
    () => service.connectSocket(1, ""),
    TypeError
  );
});

test("PostgreSQL bigint tutor IDs are supported", (t) => {
  const service = setup(t);
  const id = "9223372036854775807";

  service.connectSocket(id, "socket-a");

  assert.equal(service.getPresence(id), "online");
});

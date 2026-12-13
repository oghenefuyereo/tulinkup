import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";

import {
  createPublicPresenceClient,
  normalizeTutorPresenceId,
  normalizePresenceStatus,
} from "../src/lib/publicPresenceClient.js";

class FakeSocket extends EventEmitter {
  connected = false;
  requests = [];

  connect() {
    this.connected = true;
    this.emit("connect");
  }

  disconnect() {
    this.connected = false;
    this.emit("disconnect");
  }

  timeout() {
    return {
      emit: (event, payload, ack) => {
        this.requests.push({ event, payload });
        ack(null, { success: true });
        this.emit("request");
      },
    };
  }
}

function setup(t) {
  const socket = new FakeSocket();
  const changes = [];

  const client = createPublicPresenceClient({
    serverUrl: "http://localhost:5001",
    socketFactory: () => socket,
    onChange: state => changes.push(state),
  });

  t.after(() => client.stop());

  return {
    socket,
    client,
    latest: () => changes.at(-1),
  };
}

test("normalizes supported tutor IDs", () => {
  assert.equal(normalizeTutorPresenceId(12), "12");
  assert.equal(normalizeTutorPresenceId("9223372036854775807"),
    "9223372036854775807");

  for (const id of [null, 0, -1, "01", "abc", {},
    "9223372036854775808", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(normalizeTutorPresenceId(id), null);
  }
});

test("accepts only supported presence statuses", () => {
  for (const status of ["online", "appointment", "in_session"]) {
    assert.equal(normalizePresenceStatus(status), status);
  }

  assert.equal(normalizePresenceStatus("available"), null);
  assert.equal(normalizePresenceStatus(null), null);
});

test("receives initial presence and realtime transitions", async t => {
  const { client, socket, latest } = setup(t);

  const requested = once(socket, "request");
  client.setTutorIds(["12"]);
  await requested;

  socket.emit("presence:snapshot", {
    statuses: { "12": "appointment" },
  });

  assert.equal(latest().statuses["12"], "appointment");

  for (const status of ["online", "in_session", "online", "appointment"]) {
    socket.emit("presence:updated", {
      tutorId: "12",
      presenceStatus: status,
    });

    assert.equal(latest().statuses["12"], status);
  }
});

test("ignores unrequested IDs and invalid statuses", async t => {
  const { client, socket, latest } = setup(t);

  const requested = once(socket, "request");
  client.setTutorIds(["12", "13"]);
  await requested;

  socket.emit("presence:snapshot", {
    statuses: {
      "12": "online",
      "13": "unknown",
      "99": "in_session",
    },
  });

  assert.deepEqual(latest().statuses, { "12": "online" });

  socket.emit("presence:updated", {
    tutorId: "99",
    presenceStatus: "online",
  });

  socket.emit("presence:updated", {
    tutorId: "12",
    presenceStatus: "invalid",
  });

  assert.deepEqual(latest().statuses, { "12": "online" });
});

test("clears stale presence after connection loss", async t => {
  const { client, socket, latest } = setup(t);

  const requested = once(socket, "request");
  client.setTutorIds(["12"]);
  await requested;

  socket.emit("presence:snapshot", {
    statuses: { "12": "in_session" },
  });

  socket.disconnect();

  assert.equal(latest().phase, "unavailable");
  assert.deepEqual(latest().statuses, {});
});

test("deduplicates IDs and limits subscriptions to 100 tutors", async t => {
  const { client, socket } = setup(t);

  const requested = once(socket, "request");

  client.setTutorIds([
    ...Array.from({ length: 150 }, (_, i) => String(i + 1)),
    "1", "2", "invalid",
  ]);

  await requested;

  const ids = socket.requests[0].payload.tutorIds;

  assert.equal(ids.length, 100);
  assert.equal(new Set(ids).size, 100);
  assert.equal(ids.includes("invalid"), false);
});

test("disconnects when no tutors remain registered", async t => {
  const { client, socket, latest } = setup(t);

  const requested = once(socket, "request");
  client.setTutorIds(["12"]);
  await requested;

  client.setTutorIds([]);

  assert.equal(socket.connected, false);
  assert.equal(latest().phase, "initial");
  assert.deepEqual(latest().statuses, {});
});

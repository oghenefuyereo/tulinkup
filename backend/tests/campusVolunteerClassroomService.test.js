"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCampusVolunteerClassroomService
} = require("../src/services/campusVolunteerClassroomService");

const {
  campusRoomName,
  bookingFromRoom,
  createCampusClassroomLifecycle
} = require("../src/services/campusClassroomLifecycle");

const ID = "11111111-1111-4111-8111-111111111111";
const ROOM = `campus-volunteer-staging-${ID}`;

function fixture(initial = "scheduled") {
  let state = initial;
  let eligible = true;
  let failDelete = false;

  const calls = [];
  const rooms = new Set();

  const response = {
    bookingId: ID,
    roomName: `campus-volunteer-${ID}`,
    participantName: "Test Student",
    participantRole: "volunteer",
    freeOfCharge: true
  };

  async function query(sql, args) {
    if (!args) {
      calls.push(sql);
      return { rows: [] };
    }

    if (sql.includes("cleanup_candidates")) {
      return {
        rows: state === "ending" ||
          (state === "live" && !eligible)
          ? [{ booking_id: ID }]
          : []
      };
    }

    if (sql.includes("campus_classroom_reconcile")) {
      const [, action, force] = args;

      calls.push(`reconcile:${action}`);

      if (
        action === "prepare" &&
        state === "live" &&
        (!eligible || force)
      ) state = "ending";

      if (action === "finish" && state === "ending") {
        state = "ended";
      }

      return {
        rows: [{
          result: {
            roomName: response.roomName,
            participantIds: ["17", "18"],
            classroomStatus: state,
            shouldClose: state !== "live"
          }
        }]
      };
    }

    const [, actor, action] = args;

    calls.push(`action:${action}`);

    if (!["17", "18"].includes(String(actor))) {
      throw Object.assign(
        new Error("Not a participant"),
        { code: "CV005" }
      );
    }

    if (
      ["start", "begin_end", "finish_end"].includes(action) &&
      String(actor) !== "17"
    ) {
      throw Object.assign(
        new Error("Not a volunteer"),
        { code: "CV001" }
      );
    }

    if (action === "start") {
      if (state === "ended" || state === "ending") {
        throw Object.assign(new Error("Closed"), { code: "CV003" });
      }

      state = "live";
    }

    if (action === "join" && (state !== "live" || !eligible)) {
      throw Object.assign(new Error("Unavailable"), { code: "CV003" });
    }

    if (action === "begin_end" && state === "live") {
      state = "ending";
    }

    if (action === "finish_end" && state === "ending") {
      state = "ended";
    }

    return {
      rows: [{
        result: {
          ...response,
          classroomStatus: state,
          bookingStatus: state === "ended" ? "completed" : "accepted",
          canStart: state === "scheduled" && eligible,
          canJoin: state === "live" && eligible,
          canEnd: state === "live" || state === "ending"
        }
      }]
    };
  }

  const database = {
    query,
    async connect() {
      return {
        query,
        release() { calls.push("release"); }
      };
    }
  };

  const roomService = {
    async listRooms(names) {
      return [...rooms]
        .filter(name => !names || names.includes(name))
        .map(name => ({ name }));
    },
    async createRoom(options) {
      calls.push(options);
      rooms.add(options.name);
    },
    async removeParticipant(name, identity) {
      calls.push(`remove:${name}:${identity}`);
    },
    async deleteRoom(name) {
      calls.push(`delete:${name}`);

      if (failDelete) throw new Error("Provider unavailable");

      rooms.delete(name);
    }
  };

  const livekit = {
    LIVEKIT_URL: "wss://example.invalid",
    roomService,
    async generateLiveKitToken(options) {
      calls.push({ token: options });
      return "mock-access-token";
    }
  };

  return {
    calls,
    rooms,
    expire() { eligible = false; },
    failClosure() { failDelete = true; },
    get state() { return state; },
    service: createCampusVolunteerClassroomService({
      database,
      livekit,
      namespace: "staging"
    }),
    lifecycle: createCampusClassroomLifecycle({
      database,
      livekit,
      namespace: "staging",
      enabled: () => true
    })
  };
}

test("rooms are isolated by deployment namespace", () => {
  assert.equal(campusRoomName(ID, "staging"), ROOM);
  assert.equal(bookingFromRoom(ROOM, "staging"), ID);

  assert.equal(
    bookingFromRoom(`campus-volunteer-production-${ID}`, "staging"),
    null
  );

  assert.equal(bookingFromRoom("group-123", "staging"), null);
});

test("invalid requests cannot access the database", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.perform("17", ID, "start", { actorId: "18" }),
    { status: 400 }
  );

  assert.equal(f.calls.length, 0);
});

test("classroom status does not return access tokens", async () => {
  const f = fixture();

  const result = await f.service.readStatus("17", ID);

  assert.equal(result.classroom.canStart, true);
  assert.equal(result.connection, undefined);
  assert.equal(result.classroom.participantName, undefined);
  assert.equal(result.classroom.roomName, undefined);
});

test("unrelated student cannot access a classroom", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.readStatus("99", ID),
    { status: 404 }
  );
});

test("student cannot start classroom", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.perform("18", ID, "start", {}),
    { status: 403 }
  );

  assert.ok(f.calls.includes("ROLLBACK"));
  assert.equal(f.rooms.size, 0);
});

test("student must wait for volunteer to start", async () => {
  const f = fixture();

  await assert.rejects(
    f.service.perform("18", ID, "join", {}),
    { status: 409 }
  );

  assert.equal(f.rooms.size, 0);
});

test("start creates a private two-person Campus room", async () => {
  const f = fixture();

  const result = await f.service.perform("17", ID, "start", {});

  assert.equal(result.classroom.classroomStatus, "live");
  assert.equal(result.connection.token, "mock-access-token");
  assert.ok(f.rooms.has(ROOM));

  assert.ok(f.calls.some(call =>
    call?.name === ROOM && call.maxParticipants === 2
  ));

  assert.ok(f.calls.some(call =>
    call?.token?.roomName === ROOM &&
    String(call.token.userId) === "17"
  ));

  assert.ok(f.calls.includes("COMMIT"));
});

test("learner can join a live campus classroom", async () => {
  const f = fixture("live");
  f.rooms.add(ROOM);

  const result = await f.service.perform("18", ID, "join", {});

  assert.equal(result.classroom.canJoin, true);

  assert.ok(f.calls.some(call =>
    call?.token?.roomName === ROOM &&
    String(call.token.userId) === "18"
  ));
});

test("student cannot end the classroom", async () => {
  const f = fixture("live");

  await assert.rejects(
    f.service.perform("18", ID, "end", {}),
    { status: 403 }
  );
});

test("volunteer closes the room and completes booking", async () => {
  const f = fixture("live");
  f.rooms.add(ROOM);

  const result = await f.service.perform("17", ID, "end", {});

  assert.equal(result.classroom.classroomStatus, "ended");
  assert.equal(result.classroom.bookingStatus, "completed");
  assert.equal(f.rooms.has(ROOM), false);
});

test("failed room closure does not complete booking", async () => {
  const f = fixture("live");
  f.rooms.add(ROOM);
  f.failClosure();

  await assert.rejects(
    f.service.perform("17", ID, "end", {}),
    { status: 503 }
  );

  assert.equal(f.state, "ending");
  assert.ok(!f.calls.includes("reconcile:finish"));
});

test("expired classroom cleanup preserves other rooms", async () => {
  const f = fixture("live");

  const production = `campus-volunteer-production-${ID}`;

  f.rooms.add(ROOM);
  f.rooms.add(production);
  f.rooms.add("group-123");
  f.expire();

  await f.lifecycle.runCleanup();

  assert.equal(f.state, "ended");
  assert.equal(f.rooms.has(ROOM), false);
  assert.ok(f.rooms.has(production));
  assert.ok(f.rooms.has("group-123"));
});

test("cleanup preserves an eligible live classroom", async () => {
  const f = fixture("live");
  f.rooms.add(ROOM);

  await f.lifecycle.runCleanup();

  assert.equal(f.state, "live");
  assert.ok(f.rooms.has(ROOM));
});

test("verified authorized join is permitted", async () => {
  const f = fixture("live");

  await f.lifecycle.guardVerifiedEvent({
    event: "participant_joined",
    room: { name: ROOM },
    participant: { identity: "18" }
  });

  assert.ok(!f.calls.some(call =>
    String(call).startsWith("remove:")
  ));
});

test("unauthorized connection is removed without closing valid room", async () => {
  const f = fixture("live");
  f.rooms.add(ROOM);

  await f.lifecycle.guardVerifiedEvent({
    event: "participant_joined",
    room: { name: ROOM },
    participant: { identity: "99" }
  });

  assert.ok(f.calls.includes(`remove:${ROOM}:99`));
  assert.ok(f.rooms.has(ROOM));
  assert.equal(f.state, "live");
});

test("webhook ignores rooms in another environment", async () => {
  const f = fixture("ended");

  await f.lifecycle.guardVerifiedEvent({
    event: "participant_joined",
    room: { name: `campus-volunteer-production-${ID}` },
    participant: { identity: "18" }
  });

  assert.equal(f.calls.length, 0);
});

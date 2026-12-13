"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ParticipantInfo_State
} = require("livekit-server-sdk");

const {
  createTutorPresenceService
} = require("../src/services/tutorPresenceService");

const {
  createLiveKitPresenceService
} = require("../src/services/liveKitPresenceService");

const ROOM = "tulinkup-test-room";
const TUTOR = "101";

function setup(t) {
  const presence = createTutorPresenceService({
    disconnectGraceMs: 0
  });

  const state = {
    eligible: true,
    roomExists: true,
    participants: [],
    queries: 0,
    requests: 0
  };

  const database = {
    async query() {
      state.queries++;

      return {
        rows: state.eligible
          ? [{ room_name: ROOM, tutor_id: TUTOR }]
          : []
      };
    }
  };

  const roomService = {
    async listRooms() {
      state.requests++;

      return state.roomExists
        ? [{ name: ROOM }]
        : [];
    },

    async listParticipants() {
      state.requests++;
      return [...state.participants];
    }
  };

  const service = createLiveKitPresenceService({
    database,
    roomService,
    presence
  });

  function participant(
    identity = TUTOR,
    sid = "PA_test",
    status = ParticipantInfo_State.ACTIVE
  ) {
    return {
      identity,
      sid,
      state: status
    };
  }

  function event(name = "participant_joined") {
    return service.handleVerifiedEvent({
      event: name,
      room: { name: ROOM }
    });
  }

  t.after(() => presence.dispose());

  return {
    presence,
    state,
    service,
    participant,
    event
  };
}

test("active tutor becomes in session", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];

  await event();

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("student participation does not change tutor presence", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant("202")];

  await event();

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("joining participant is not yet in session", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [
    participant(TUTOR, "PA_test", ParticipantInfo_State.JOINING)
  ];

  await event();

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("tutor departure restores online status", async t => {
  const { presence, state, participant, event } = setup(t);

  presence.connectSocket(TUTOR, "socket-1");

  state.participants = [participant()];
  await event();

  state.participants = [];
  await event("participant_left");

  assert.equal(presence.getPresence(TUTOR), "online");
});

test("offline tutor departure restores appointment status", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];
  await event();

  state.participants = [];
  await event("participant_left");

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("finished room clears classroom presence", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];
  await event();

  state.roomExists = false;
  await event("room_finished");

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("ineligible tutor cannot acquire classroom presence", async t => {
  const { presence, state, participant, event } = setup(t);

  state.eligible = false;
  state.participants = [participant()];

  await event();

  assert.equal(presence.getPresence(TUTOR), "appointment");
  assert.equal(state.requests, 0);
});

test("eligibility removal clears existing classroom presence", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];
  await event();

  state.eligible = false;
  await event();

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("delayed departure cannot remove active tutor", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];
  await event();

  await event("participant_left");

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("delayed join cannot restore absent tutor", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];
  await event();

  state.participants = [];
  await event("participant_left");
  await event("participant_joined");

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("duplicate events do not publish duplicate statuses", async t => {
  const { presence, state, participant, event } = setup(t);

  const changes = [];
  presence.subscribe(change => changes.push(change));

  state.participants = [participant()];

  await event();
  await event();
  await event();

  assert.equal(changes.length, 1);
});

test("reconnection replaces old participant identifiers", async t => {
  const { presence, state, participant, event } = setup(t);

  const changes = [];
  presence.subscribe(change => changes.push(change));

  state.participants = [participant(TUTOR, "PA_old")];
  await event();

  state.participants = [participant(TUTOR, "PA_new")];
  await event();

  presence.leaveSession(TUTOR, ROOM, "PA_old");

  assert.equal(presence.getPresence(TUTOR), "in_session");
  assert.equal(changes.length, 1);

  presence.leaveSession(TUTOR, ROOM, "PA_new");

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("ending one room preserves another classroom", async t => {
  const { presence, state, participant, event } = setup(t);

  presence.joinSession(TUTOR, "another-room", "PA_other");

  state.participants = [participant()];
  await event();

  state.roomExists = false;
  await event("room_finished");

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("unsupported webhook events are ignored", async t => {
  const { state, event } = setup(t);

  await event("track_published");

  assert.equal(state.queries, 0);
  assert.equal(state.requests, 0);
});

test("unrelated room names are ignored", async t => {
  const { state, service } = setup(t);

  await service.handleVerifiedEvent({
    event: "participant_joined",
    room: { name: "unrelated-room" }
  });

  assert.equal(state.queries, 0);
});

test("concurrent duplicate events preserve correct status", async t => {
  const { presence, state, participant, event } = setup(t);

  state.participants = [participant()];

  await Promise.all([
    event(),
    event(),
    event()
  ]);

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

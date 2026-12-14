"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  ParticipantInfo_State
} = require("livekit-server-sdk");

const {
  createStudentPresenceService
} = require("../src/services/studentPresenceService");

const {
  createLiveKitStudentPresenceService
} = require("../src/services/liveKitStudentPresenceService");

const ROOM = "tulinkup-test-room";

function setup(t) {
  const presence = createStudentPresenceService({
    disconnectGraceMs: 0
  });

  let rows = [];
  let failure = false;

  const service = createLiveKitStudentPresenceService({
    presence,

    database: {
      async query(sql, params) {
        assert.match(sql, /enrollment_status = 'confirmed'/);
        assert.match(sql, /s\.status = 'live'/);
        assert.equal(params[0], ROOM);

        if (failure) throw new Error("Database unavailable");

        return { rows };
      }
    },

    paymentEligible: row => row.eligible === true
  });

  t.after(() => presence.dispose());

  return {
    service,
    presence,
    setRows(value) {
      rows = value;
    },
    fail() {
      failure = true;
    }
  };
}

function participant(id, state = ParticipantInfo_State.ACTIVE) {
  return {
    identity: id,
    sid: `participant-${id}`,
    state
  };
}

test("verified student enters a classroom", async t => {
  const { service, presence, setRows } = setup(t);

  presence.connectSocket("9", "student-tab");

  setRows([{ student_id: "9", eligible: true }]);

  await service.reconcileRoom(ROOM, [participant("9")]);

  assert.equal(presence.getPresence("9"), "in_session");
});

test("departed student returns to online", async t => {
  const { service, presence, setRows } = setup(t);

  presence.connectSocket("9", "student-tab");

  setRows([{ student_id: "9", eligible: true }]);

  await service.reconcileRoom(ROOM, [participant("9")]);
  await service.reconcileRoom(ROOM, []);

  assert.equal(presence.getPresence("9"), "online");
});

test("unauthorized participants remain offline", async t => {
  const { service, presence, setRows } = setup(t);

  setRows([]);

  await service.reconcileRoom(ROOM, [participant("9")]);

  assert.equal(presence.getPresence("9"), "offline");
});

test("ineligible payments cannot create classroom presence", async t => {
  const { service, presence, setRows } = setup(t);

  setRows([{ student_id: "9", eligible: false }]);

  await service.reconcileRoom(ROOM, [participant("9")]);

  assert.equal(presence.getPresence("9"), "offline");
});

test("multiple enrolled students receive classroom presence", async t => {
  const { service, presence, setRows } = setup(t);

  setRows([
    { student_id: "9", eligible: true },
    { student_id: "10", eligible: true }
  ]);

  await service.reconcileRoom(ROOM, [
    participant("9"),
    participant("10")
  ]);

  assert.equal(presence.getPresence("9"), "in_session");
  assert.equal(presence.getPresence("10"), "in_session");

  service.clearRoom(ROOM);

  assert.equal(presence.getPresence("9"), "offline");
  assert.equal(presence.getPresence("10"), "offline");
});

test("database failure clears unverified classroom presence", async t => {
  const { service, presence, setRows, fail } = setup(t);

  setRows([{ student_id: "9", eligible: true }]);

  await service.reconcileRoom(ROOM, [participant("9")]);

  fail();

  await assert.rejects(
    service.reconcileRoom(ROOM, [participant("9")])
  );

  assert.equal(presence.getPresence("9"), "offline");
});

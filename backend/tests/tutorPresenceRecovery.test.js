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

const {
  createTutorPresenceWorker
} = require("../src/workers/tutorPresenceWorker");

const ROOM = "tulinkup-recovery-test";
const TUTOR = "101";

function setup(t) {
  const presence = createTutorPresenceService({
    disconnectGraceMs: 0
  });

  const state = {
    live: true,
    eligible: true,
    databaseFailure: false,
    discoveryFailure: false,
    liveKitFailure: false,
    participants: [{
      identity: TUTOR,
      sid: "PA_recovery",
      state: ParticipantInfo_State.ACTIVE
    }]
  };

  const database = {
    async query(sql) {
      if (state.databaseFailure) {
        throw new Error("Simulated database failure.");
      }

      if (sql.includes("SELECT DISTINCT room_name")) {
        if (state.discoveryFailure) {
          throw new Error("Simulated discovery failure.");
        }

        return {
          rows: state.live
            ? [{ room_name: ROOM }]
            : []
        };
      }

      return {
        rows: state.live && state.eligible
          ? [{ room_name: ROOM, tutor_id: TUTOR }]
          : []
      };
    }
  };

  const roomService = {
    async listRooms() {
      if (state.liveKitFailure) {
        throw new Error("Simulated LiveKit failure.");
      }

      return state.live ? [{ name: ROOM }] : [];
    },

    async listParticipants() {
      return [...state.participants];
    }
  };

  const service = createLiveKitPresenceService({
    database,
    roomService,
    presence
  });

  t.after(() => presence.dispose());

  return { presence, state, service };
}

test("startup recovery restores active classroom", async t => {
  const { presence, service } = setup(t);

  assert.equal(presence.getPresence(TUTOR), "appointment");

  const result = await service.reconcileAllRooms();

  assert.deepEqual(result, { checked: 1, failed: 0 });
  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("recovery removes completed classroom", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.live = false;

  await service.reconcileAllRooms();

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("recovery detects missed participant departure", async t => {
  const { presence, state, service } = setup(t);

  presence.connectSocket(TUTOR, "socket-1");

  await service.reconcileAllRooms();

  state.participants = [];

  await service.reconcileAllRooms();

  assert.equal(presence.getPresence(TUTOR), "online");
});

test("recovery removes ineligible classroom tutor", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.eligible = false;

  await service.reconcileAllRooms();

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("LiveKit failure clears unverified classroom state", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.liveKitFailure = true;

  const result = await service.reconcileAllRooms();

  assert.equal(result.failed, 1);
  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("successful recovery restores status after failure", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.liveKitFailure = true;
  await service.reconcileAllRooms();

  state.liveKitFailure = false;
  await service.reconcileAllRooms();

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("database-wide failure clears unverified tracked rooms", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.databaseFailure = true;

  await assert.rejects(service.reconcileAllRooms());

  assert.equal(presence.getPresence(TUTOR), "appointment");
});

test("discovery failure preserves independently verified room", async t => {
  const { presence, state, service } = setup(t);

  await service.reconcileAllRooms();

  state.discoveryFailure = true;

  await assert.rejects(service.reconcileAllRooms());

  assert.equal(presence.getPresence(TUTOR), "in_session");
});

test("no live classrooms require no room reconciliation", async t => {
  const { state, service } = setup(t);

  state.live = false;

  assert.deepEqual(
    await service.reconcileAllRooms(),
    { checked: 0, failed: 0 }
  );
});

function setupWorker(t, reconcileAllRooms) {
  let callback;
  let interval;
  let cancelled = false;

  const worker = createTutorPresenceWorker({
    service: { reconcileAllRooms },
    logger: {
      warn() {},
      error() {}
    },
    schedule(fn, ms) {
      callback = fn;
      interval = ms;
      return 1;
    },
    cancel() {
      cancelled = true;
    }
  });

  t.after(() => worker.stop());

  return {
    worker,
    getCallback: () => callback,
    getInterval: () => interval,
    isCancelled: () => cancelled
  };
}

test("worker starts immediate recovery", async t => {
  let calls = 0;

  const { worker, getInterval } = setupWorker(t, async () => {
    calls++;
    return { checked: 0, failed: 0 };
  });

  worker.start();
  await worker.tick();

  assert.equal(calls, 1);
  assert.equal(getInterval(), 60000);
});

test("worker performs periodic recovery", async t => {
  let calls = 0;

  const { worker, getCallback } = setupWorker(t, async () => {
    calls++;
    return { checked: 0, failed: 0 };
  });

  worker.start();
  await worker.tick();

  await getCallback()();

  assert.equal(calls, 2);
});

test("worker prevents overlapping recovery cycles", async t => {
  let calls = 0;
  let release;

  const { worker } = setupWorker(t, async () => {
    calls++;

    await new Promise(resolve => {
      release = resolve;
    });

    return { checked: 0, failed: 0 };
  });

  worker.start();

  const first = worker.tick();
  const second = worker.tick();

  await Promise.resolve();

  assert.equal(first, second);
  assert.equal(calls, 1);

  release();

  await Promise.all([first, second]);
});

test("worker shutdown waits for active recovery", async t => {
  let release;
  let stopped = false;

  const { worker, isCancelled } = setupWorker(t, async () => {
    await new Promise(resolve => {
      release = resolve;
    });

    return { checked: 0, failed: 0 };
  });

  worker.start();
  await Promise.resolve();

  const stopping = worker.stop().then(() => {
    stopped = true;
  });

  await Promise.resolve();

  assert.equal(stopped, false);
  assert.equal(isCancelled(), true);

  release();
  await stopping;

  assert.equal(stopped, true);
});

test("worker recovers after a failed cycle", async t => {
  let calls = 0;

  const { worker } = setupWorker(t, async () => {
    calls++;

    if (calls === 1) {
      throw new Error("Simulated recovery failure.");
    }

    return { checked: 1, failed: 0 };
  });

  worker.start();
  await worker.tick();

  const result = await worker.tick();

  assert.equal(calls, 2);
  assert.equal(result.checked, 1);
});

test("stopped worker does not perform new recovery", async t => {
  let calls = 0;

  const { worker } = setupWorker(t, async () => {
    calls++;
    return { checked: 0, failed: 0 };
  });

  worker.start();
  await worker.tick();

  await worker.stop();
  await worker.tick();

  assert.equal(calls, 1);
});

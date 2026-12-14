"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  recordVerifiedCampusAttendance,
  createCampusVolunteerActivityService
} = require("../src/services/campusVolunteerAttendanceService");

const BOOKING = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";

const now = 1700000000000;

const event = {
  id: EVENT_ID,
  event: "participant_joined",
  createdAt: 1700000000n,
  room: {
    name: `campus-volunteer-staging-${BOOKING}`,
    sid: "RM_test"
  },
  participant: {
    identity: "17",
    sid: "PA_test"
  }
};

function fixture(recorded = true) {
  const calls = [];

  const database = {
    async query(sql, args) {
      calls.push({ sql, args });

      return {
        rows: [{
          recorded,
          result: {
            verifiedSeconds: 840,
            verifiedSessions: 1,
            studentsHelped: 1,
            approvedTopics: 1,
            page: 1,
            hasMore: false,
            sessions: []
          }
        }]
      };
    }
  };

  return {
    database,
    calls,
    activity: createCampusVolunteerActivityService({
      database
    })
  };
}

const options = {
  authorizedJoin: true,
  namespace: "staging",
  enabled: true,
  now
};

test("authorized Campus join records the verified event", async () => {
  const f = fixture();

  assert.equal(
    await recordVerifiedCampusAttendance(
      f.database, event, options
    ),
    true
  );

  assert.deepEqual(f.calls[0].args, [
    BOOKING,
    EVENT_ID,
    "17",
    "RM_test",
    "PA_test",
    "participant_joined",
    new Date(now).toISOString()
  ]);
});

test("unauthorized join cannot be recorded", async () => {
  const f = fixture();

  assert.equal(
    await recordVerifiedCampusAttendance(
      f.database, event,
      { ...options, authorizedJoin: false }
    ),
    false
  );

  assert.equal(f.calls.length, 0);
});

test("departure can be recorded after classroom closure", async () => {
  const f = fixture();

  assert.equal(
    await recordVerifiedCampusAttendance(
      f.database,
      { ...event, event: "participant_left" },
      { ...options, authorizedJoin: false }
    ),
    true
  );

  assert.equal(f.calls[0].args[5], "participant_left");
});

test("disabled attendance does not record events", async () => {
  const f = fixture();

  await recordVerifiedCampusAttendance(
    f.database, event,
    { ...options, enabled: false }
  );

  assert.equal(f.calls.length, 0);
});

test("another deployment cannot submit Campus attendance", async () => {
  const f = fixture();

  await recordVerifiedCampusAttendance(
    f.database, event,
    { ...options, namespace: "production" }
  );

  assert.equal(f.calls.length, 0);
});

test("ordinary classroom events remain separate", async () => {
  const f = fixture();

  await recordVerifiedCampusAttendance(
    f.database,
    { ...event, room: { ...event.room, name: "group-12" } },
    options
  );

  assert.equal(f.calls.length, 0);
});

test("invalid identifiers are rejected", async () => {
  const f = fixture();

  await recordVerifiedCampusAttendance(
    f.database,
    { ...event, id: "invalid-id" },
    options
  );

  assert.equal(f.calls.length, 0);
});

test("future timestamps are rejected", async () => {
  const f = fixture();

  await recordVerifiedCampusAttendance(
    f.database,
    { ...event, createdAt: 1700001000n },
    options
  );

  assert.equal(f.calls.length, 0);
});

test("duplicate database events do not earn new credit", async () => {
  const f = fixture(false);

  assert.equal(
    await recordVerifiedCampusAttendance(
      f.database, event, options
    ),
    false
  );
});

test("activity is scoped to the authenticated volunteer", async () => {
  const f = fixture();

  const result = await f.activity.getActivity("17", {
    page: "1"
  });

  assert.deepEqual(f.calls[0].args, ["17", 1]);

  assert.equal(result.activity.verifiedSeconds, 840);
  assert.equal(result.activity.studentsHelped, 1);
});

test("forged volunteer identity is rejected", async () => {
  const f = fixture();

  await assert.rejects(
    f.activity.getActivity("17", { userId: "18" }),
    { status: 400 }
  );

  assert.equal(f.calls.length, 0);
});

test("invalid activity pagination is rejected", async () => {
  const f = fixture();

  await assert.rejects(
    f.activity.getActivity("17", { page: "1001" }),
    { status: 400 }
  );

  assert.equal(f.calls.length, 0);
});

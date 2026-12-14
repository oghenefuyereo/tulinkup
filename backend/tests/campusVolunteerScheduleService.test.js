"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateSchedule,
  createCampusVolunteerScheduleService
} = require("../src/services/campusVolunteerScheduleService");

const valid = {
  timeZone: "America/Toronto",
  expectedRevision: 0,
  windows: [
    { day: 1, startMinute: 540, endMinute: 720 }
  ]
};

test("valid weekly availability is accepted", () => {
  const result = validateSchedule(valid);

  assert.equal(result.timeZone, "America/Toronto");
  assert.deepEqual(result.windows, valid.windows);
});

test("overlapping periods are rejected", () => {
  assert.throws(() => validateSchedule({
    ...valid,
    windows: [
      { day: 1, startMinute: 540, endMinute: 720 },
      { day: 1, startMinute: 600, endMinute: 780 }
    ]
  }), /overlap/);
});

test("adjacent availability periods are accepted", () => {
  const result = validateSchedule({
    ...valid,
    windows: [
      { day: 1, startMinute: 540, endMinute: 600 },
      { day: 1, startMinute: 600, endMinute: 660 }
    ]
  });

  assert.equal(result.windows.length, 2);
});

test("invalid time zones and forged account fields are rejected", () => {
  assert.throws(() => validateSchedule({
    ...valid,
    timeZone: "Invalid/TimeZone"
  }));

  assert.throws(() => validateSchedule({
    ...valid,
    userId: "99"
  }));
});

test("empty availability is allowed", () => {
  assert.deepEqual(
    validateSchedule({ ...valid, windows: [] }).windows,
    []
  );
});

test("ineligible students cannot save availability", async () => {
  const service = createCampusVolunteerScheduleService({
    database: {
      async query() {
        return { rows: [{ eligible: false }] };
      }
    }
  });

  await assert.rejects(
    service.saveSchedule("1", valid),
    error => error.status === 403
  );
});

test("ineligible students do not receive schedule data", async () => {
  const service = createCampusVolunteerScheduleService({
    database: {
      async query() {
        return { rows: [{ eligible: false }] };
      }
    }
  });

  assert.deepEqual(
    await service.getSchedule("1"),
    { eligible: false, schedule: null }
  );
});

test("stale schedule revisions are rejected", async () => {
  const service = createCampusVolunteerScheduleService({
    database: {
      async query() {
        return {
          rows: [{ eligible: true, revision: 2 }]
        };
      }
    }
  });

  await assert.rejects(
    service.saveSchedule("1", valid),
    error => error.status === 409
  );
});

test("first schedule is created for the authenticated student", async () => {
  const service = createCampusVolunteerScheduleService({
    database: {
      async query(sql, values) {
        if (sql.includes("LEFT JOIN")) {
          return {
            rows: [{ eligible: true, revision: null }]
          };
        }

        if (sql.includes("pg_timezone_names")) {
          return { rows: [{ "?column?": 1 }] };
        }

        assert.match(sql, /ON CONFLICT/);
        assert.equal(String(values[0]), "1");

        return {
          rows: [{
            time_zone: values[1],
            weekly_windows: JSON.parse(values[2]),
            revision: 1
          }]
        };
      }
    }
  });

  const result = await service.saveSchedule("1", valid);

  assert.equal(result.schedule.revision, 1);
  assert.deepEqual(result.schedule.windows, valid.windows);
});

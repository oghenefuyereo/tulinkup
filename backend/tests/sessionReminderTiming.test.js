"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  getDueReminderRules,
} = require("../src/utils/sessionReminderTiming");

const now = new Date("2026-12-10T12:00:00Z");

function rules(minutes) {
  const start = new Date(
    now.getTime() + minutes * 60000
  );

  return getDueReminderRules(start, now);
}

test("24-hour reminder uses email only", () => {
  assert.equal(rules(1440).length, 1);
  assert.equal(rules(1440)[0].minutes, 1440);
  assert.deepEqual(rules(1440)[0].channels, ["email"]);
});

test("24-hour reminder supports limited recovery", () => {
  assert.equal(rules(1400)[0].minutes, 1440);
});

test("one-hour reminder uses both channels", () => {
  assert.equal(rules(60)[0].minutes, 60);
  assert.deepEqual(
    rules(60)[0].channels,
    ["email", "in_app"]
  );
});

test("one-hour reminder supports limited recovery", () => {
  assert.equal(rules(50)[0].minutes, 60);
});

test("15-minute reminder uses in-app only", () => {
  assert.equal(rules(15)[0].minutes, 15);
  assert.deepEqual(rules(15)[0].channels, ["in_app"]);
});

test("expired reminder windows are skipped", () => {
  assert.deepEqual(rules(1380), []);
  assert.deepEqual(rules(45), []);
  assert.deepEqual(rules(30), []);
});

test("future sessions outside windows are skipped", () => {
  assert.deepEqual(rules(1441), []);
  assert.deepEqual(rules(61), []);
  assert.deepEqual(rules(16), []);
});

test("sessions starting now are skipped", () => {
  assert.deepEqual(rules(0), []);
});

test("past sessions are skipped", () => {
  assert.deepEqual(rules(-15), []);
});

test("invalid scheduling values are rejected", () => {
  assert.deepEqual(getDueReminderRules("invalid", now), []);
  assert.deepEqual(getDueReminderRules(null, now), []);
  assert.deepEqual(
    getDueReminderRules(now, "invalid"),
    []
  );
});

test("timezone offsets represent the same instant", () => {
  const utc = getDueReminderRules(
    "2026-12-10T13:00:00Z", now
  );

  const eastern = getDueReminderRules(
    "2026-12-10T08:00:00-05:00", now
  );

  assert.deepEqual(utc, eastern);
});

test("reminder windows never overlap", () => {
  for (let minute = 0; minute <= 1500; minute++) {
    assert.ok(rules(minute).length <= 1);
  }
});

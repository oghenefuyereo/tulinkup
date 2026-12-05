const { test } = require("node:test");
const assert = require("node:assert/strict");

test("Toronto evening remains bookable when UTC evening has passed", async () => {
  const { expandBookingAvailability, availableForDuration } =
    await import("../src/lib/bookingAvailability.mjs");
  const slots = expandBookingAvailability([
    { id: "7", date: "2026-12-05", startTime: "17:00", endTime: "22:00" },
    { id: "6", date: "2026-12-05", startTime: "03:53", endTime: "12:00" },
  ], new Date("2026-12-05T22:06:36Z"));
  assert.equal(slots[0].startTime, "17:30");
  assert.equal(slots.at(-1).startTime, "21:30");
  assert.equal(slots.length, 9);
  assert.equal(slots[0].availabilityId, "7");
  assert.equal(new Set(slots.map(s => s.id)).size, slots.length);
  assert.equal(availableForDuration(slots.at(-1), 60), false);
  assert.equal(availableForDuration(slots.at(-1), 30), true);
});

test("UTC date rollover does not hide Toronto availability", async () => {
  const { expandBookingAvailability } = await import("../src/lib/bookingAvailability.mjs");
  const slots = expandBookingAvailability([
    { id: "1", date: "2026-12-05", startTime: "20:00", endTime: "23:00" },
    { id: "2", date: "2026-12-06", startTime: "09:15", endTime: "10:15" },
  ], new Date("2026-12-06T01:05:00Z"));
  assert.equal(slots[0].startTime, "20:30");
  assert.deepEqual(slots.filter(x => x.date === "2026-12-06").map(x => x.startTime), ["09:15", "09:30"]);
});

test("summer daylight saving, expired windows, overlapping windows", async () => {
  const { expandBookingAvailability } = await import("../src/lib/bookingAvailability.mjs");
  const slots = expandBookingAvailability([
    { id: "old", date: "2026-07-01", startTime: "09:00", endTime: "10:00" },
    { id: "short", date: "2026-07-01", startTime: "17:00", endTime: "18:00" },
    { id: "long", date: "2026-07-01", startTime: "17:00", endTime: "19:00" },
  ], new Date("2026-07-01T21:05:00Z"));
  assert.deepEqual(slots.map(x => x.startTime), ["17:30", "18:00", "18:30"]);
  assert.ok(slots.every(x => x.availabilityId === "long"));
});

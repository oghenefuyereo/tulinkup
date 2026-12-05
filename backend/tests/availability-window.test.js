const { test } = require("node:test");
const assert = require("node:assert/strict");
const { bookingFitsAvailability, UPCOMING_AVAILABILITY_SQL } = require("../src/utils/schedulingConflict");

test("public availability compares Toronto end timestamps", () => {
  assert.match(UPCOMING_AVAILABILITY_SQL, /AT TIME ZONE 'America\/Toronto'/);
  assert.match(UPCOMING_AVAILABILITY_SQL, /CURRENT_TIMESTAMP/);
});

test("the requested start and full duration must fit the locked window", () => {
  const fits = (start, duration) => bookingFitsAvailability(start, duration, "17:00:00", "22:00:00");
  assert.equal(fits("17:30", 60), true);
  assert.equal(fits("21:30", 30), true);
  assert.equal(fits("21:30", 60), false);
  assert.equal(fits("16:59", 60), false);
  assert.equal(fits("22:00", 30), false);
  assert.equal(fits("21:30:01", 30), false);
  assert.equal(fits("bad", 30), false);
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getCompletedSessionCount } = require("../src/services/tutorCompletedSessions");

test("queries the aggregate with the tutor user ID and configured deployment origin", async () => {
  const old = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "https://staging.example/path";
  try {
    const count = await getCompletedSessionCount({ async query(sql, args) {
      assert.match(sql, /tutor_completed_session_count\(\$1::bigint,\$2::text\)/);
      assert.deepEqual(args, ["42", "https://staging.example"]);
      return { rows: [{ count: "13" }] };
    } }, "42");
    assert.equal(count, 13);
  } finally {
    if (old === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = old;
  }
});

test("zero is distinct from invalid data and an unavailable aggregate", async () => {
  for (const [raw, expected] of [["0", 0], [0, 0], ["", null], [null, null], [-1, null], ["9007199254740992", null]]) {
    assert.equal(await getCompletedSessionCount({ query: async () => ({ rows: [{ count: raw }] }) }, 42), expected);
  }
  assert.equal(await getCompletedSessionCount({ query: async () => { throw new Error("unavailable"); } }, 42), null);
});

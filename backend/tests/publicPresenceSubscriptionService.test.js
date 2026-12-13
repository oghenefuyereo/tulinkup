"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const dbPath = require.resolve("../src/config/db");

require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query() {
      throw new Error("Unexpected database access.");
    }
  }
};

const {
  validateSubscription,
  getEligibleTutorIds,
  createSubscriptionRateLimiter
} = require("../src/services/publicPresenceSubscriptionService");

test("accepts valid tutor IDs", () => {
  assert.deepEqual(
    validateSubscription({
      tutorIds: ["101", "102", 103]
    }),
    ["101", "102", "103"]
  );
});

test("removes duplicate tutor IDs", () => {
  assert.deepEqual(
    validateSubscription({
      tutorIds: ["101", 101, "102"]
    }),
    ["101", "102"]
  );
});

test("accepts an empty subscription", () => {
  assert.deepEqual(
    validateSubscription({ tutorIds: [] }),
    []
  );
});

test("accepts exactly 100 tutor IDs", () => {
  const tutorIds = Array.from(
    { length: 100 },
    (_, index) => String(index + 1)
  );

  assert.equal(
    validateSubscription({ tutorIds }).length,
    100
  );
});

test("rejects more than 100 tutor IDs", () => {
  assert.throws(() =>
    validateSubscription({
      tutorIds: Array(101).fill("101")
    })
  );
});

test("rejects malformed subscription payloads", () => {
  for (const payload of [
    null,
    undefined,
    [],
    {},
    { tutorIds: "101" },
    { tutorIds: null }
  ]) {
    assert.throws(() =>
      validateSubscription(payload)
    );
  }
});

test("rejects client-controlled status properties", () => {
  assert.throws(() =>
    validateSubscription({
      tutorIds: ["101"],
      presenceStatus: "online"
    })
  );
});

test("rejects invalid and unsafe tutor IDs", () => {
  for (const id of [
    "0",
    "-1",
    "001",
    "1.5",
    "1 OR 1=1",
    "9223372036854775808",
    Number.MAX_SAFE_INTEGER + 1,
    null,
    {},
    true
  ]) {
    assert.throws(() =>
      validateSubscription({ tutorIds: [id] })
    );
  }
});

test("checks tutor eligibility using one parameterized query", async () => {
  let calls = 0;

  const database = {
    async query(config) {
      calls++;

      assert.match(
        config.text,
        /ANY\(\$1::bigint\[\]\)/
      );

      assert.match(
        config.text,
        /u\.role = 'tutor'/
      );

      assert.match(
        config.text,
        /u\.account_status = 'active'/
      );

      assert.match(
        config.text,
        /tp\.approval_status = 'approved'/
      );

      assert.deepEqual(
        config.values,
        [["101", "102", "103"]]
      );

      assert.equal(config.query_timeout, 5000);

      return {
        rows: [{ user_id: "101" }]
      };
    }
  };

  assert.deepEqual(
    await getEligibleTutorIds(
      database,
      ["101", "102", "103"]
    ),
    ["101"]
  );

  assert.equal(calls, 1);
});

test("does not return unrequested tutor IDs", async () => {
  const database = {
    async query() {
      return {
        rows: [
          { user_id: "101" },
          { user_id: "999" },
          { user_id: "101" }
        ]
      };
    }
  };

  assert.deepEqual(
    await getEligibleTutorIds(database, ["101"]),
    ["101"]
  );
});

test("empty subscriptions do not query the database", async () => {
  const database = {
    async query() {
      throw new Error("Database must not be queried.");
    }
  };

  assert.deepEqual(
    await getEligibleTutorIds(database, []),
    []
  );
});

test("database failures do not authorize subscriptions", async () => {
  const database = {
    async query() {
      throw new Error("Database unavailable.");
    }
  };

  await assert.rejects(
    getEligibleTutorIds(database, ["101"])
  );
});

test("allows 12 subscription requests per minute", () => {
  const limiter = createSubscriptionRateLimiter({
    now: () => 1000
  });

  for (let index = 0; index < 12; index++) {
    assert.equal(limiter.allow(), true);
  }

  assert.equal(limiter.allow(), false);
});

test("rate limiter recovers after the rolling window", () => {
  let time = 1000;

  const limiter = createSubscriptionRateLimiter({
    now: () => time
  });

  for (let index = 0; index < 12; index++) {
    assert.equal(limiter.allow(), true);
  }

  time += 59999;

  assert.equal(limiter.allow(), false);

  time += 1;

  assert.equal(limiter.allow(), true);
});

test("rate limiters maintain independent connection state", () => {
  const first = createSubscriptionRateLimiter({
    limit: 1
  });

  const second = createSubscriptionRateLimiter({
    limit: 1
  });

  assert.equal(first.allow(), true);
  assert.equal(first.allow(), false);
  assert.equal(second.allow(), true);
});

test("rejects invalid rate limiter configuration", () => {
  assert.throws(() =>
    createSubscriptionRateLimiter({ limit: 0 })
  );

  assert.throws(() =>
    createSubscriptionRateLimiter({ windowMs: -1 })
  );
});

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  discoverPrivateSessions,
  discoverGroupSessions,
  discoverDueSessions,
} = require(
  "../src/services/sessionReminderDiscoveryService"
);

const now = new Date("2026-12-10T12:00:00Z");

const booking = {
  id: "100",
  student_id: "200",
  tutor_id: "300",
  subject_name: "Mathematics",
  scheduled_at: "2026-12-10T13:00:00Z",
  duration_minutes: 60,
  hourly_rate_cents: 0,
  total_price_cents: 0,
  platform_commission_cents: 0,
  tutor_earnings_cents: 0,
  currency: "CAD",
  payment_status: "not_required",
};

const classroom = {
  id: "400",
  tutor_id: "300",
  title: "JavaScript Fundamentals",
  scheduled_at: "2026-12-10T12:15:00Z",
  duration_minutes: 60,
  price_cents: 0,
  currency: "CAD",
  minimum_students: 1,
  maximum_students: 20,
};

const enrollment = {
  student_id: "201",
  enrollment_status: "confirmed",
  currency: "CAD",
  price_cents: 0,
  amount_paid_cents: 0,
  payment_status: "not_required",
};

function mockClient({
  bookings = [],
  classes = [],
  enrollments = [],
} = {}) {
  return {
    async query(sql) {
      if (sql.includes("FROM public.bookings b")) {
        return { rows: bookings };
      }

      if (sql.includes("FROM public.group_classes g")) {
        return { rows: classes };
      }

      if (
        sql.includes(
          "FROM public.group_class_enrollments e"
        )
      ) {
        return { rows: enrollments };
      }

      throw new Error("Unexpected query.");
    },
  };
}

test("discovers eligible private tutoring", async () => {
  const result = await discoverPrivateSessions(
    mockClient({ bookings: [booking] }),
    now
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].sessionType, "one_on_one");
  assert.equal(result[0].sessionId, "100");
  assert.equal(result[0].recipients.length, 2);
  assert.equal(result[0].rules[0].minutes, 60);
});

test("private reminder includes both channels", async () => {
  const result = await discoverPrivateSessions(
    mockClient({ bookings: [booking] }),
    now
  );

  assert.deepEqual(
    result[0].rules[0].channels,
    ["email", "in_app"]
  );
});

test("rejects invalid private payment", async () => {
  const result = await discoverPrivateSessions(
    mockClient({
      bookings: [{
        ...booking,
        payment_status: null,
      }],
    }),
    now
  );

  assert.equal(result.length, 0);
});

test("skips sessions outside reminder windows", async () => {
  const result = await discoverPrivateSessions(
    mockClient({
      bookings: [{
        ...booking,
        scheduled_at: "2026-12-10T14:00:00Z",
      }],
    }),
    now
  );

  assert.equal(result.length, 0);
});

test("skips past sessions", async () => {
  const result = await discoverPrivateSessions(
    mockClient({
      bookings: [{
        ...booking,
        scheduled_at: "2026-12-10T11:00:00Z",
      }],
    }),
    now
  );

  assert.equal(result.length, 0);
});

test("discovers eligible group participants", async () => {
  const result = await discoverGroupSessions(
    mockClient({
      classes: [classroom],
      enrollments: [enrollment],
    }),
    now
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].sessionType, "group");
  assert.equal(result[0].recipients.length, 2);
  assert.equal(result[0].rules[0].minutes, 15);
});

test("group reminder excludes invalid enrollments", async () => {
  const result = await discoverGroupSessions(
    mockClient({
      classes: [classroom],
      enrollments: [
        enrollment,
        {
          ...enrollment,
          student_id: "202",
          payment_status: null,
        },
      ],
    }),
    now
  );

  assert.deepEqual(result[0].recipients, [
    { userId: "300", role: "tutor" },
    { userId: "201", role: "student" },
  ]);
});

test("rejects invalid group pricing", async () => {
  const result = await discoverGroupSessions(
    mockClient({
      classes: [{
        ...classroom,
        maximum_students: 100,
      }],
    }),
    now
  );

  assert.equal(result.length, 0);
});

test("supports tutor-only group reminders", async () => {
  const result = await discoverGroupSessions(
    mockClient({ classes: [classroom] }),
    now
  );

  assert.deepEqual(result[0].recipients, [
    { userId: "300", role: "tutor" },
  ]);
});

test("combines sessions in chronological order", async () => {
  const result = await discoverDueSessions(
    mockClient({
      bookings: [booking],
      classes: [classroom],
      enrollments: [enrollment],
    }),
    now
  );

  assert.equal(result.length, 2);
  assert.equal(result[0].sessionType, "group");
  assert.equal(result[1].sessionType, "one_on_one");
});

test("returns no reminders for empty results", async () => {
  const result = await discoverDueSessions(
    mockClient(),
    now
  );

  assert.deepEqual(result, []);
});

test("rejects invalid discovery time", async () => {
  await assert.rejects(
    discoverDueSessions(
      mockClient(),
      new Date("invalid")
    ),
    /Invalid discovery time/
  );
});

test("propagates database failures", async () => {
  await assert.rejects(
    discoverDueSessions({
      async query() {
        throw new Error("Database unavailable");
      },
    }, now),
    /Database unavailable/
  );
});

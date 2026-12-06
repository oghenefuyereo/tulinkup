"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  reminderScope,
  reserveReminder,
} = require("../src/services/sessionReminderService");

const reminder = {
  sessionType: "one_on_one",
  sessionId: "100",
  recipientId: "200",
  scheduledAt: "2026-12-10T13:00:00Z",
  minutes: 60,
  channel: "email",
};

test("reserve a valid reminder", async () => {
  const client = {
    async query(sql, values) {
      assert.match(sql, /INSERT INTO public.session_reminders/);
      assert.match(sql, /DO NOTHING/);
      assert.equal(values[1], reminderScope());
      assert.equal(values[2], "one_on_one");
      assert.equal(values[3], "100");
      assert.equal(values[4], "200");
      assert.equal(values[5], "2026-12-10T13:00:00.000Z");
      assert.equal(values[6], 60);
      assert.equal(values[7], "email");

      return { rows: [{ id: values[0] }] };
    },
  };

  const id = await reserveReminder(client, reminder);

  assert.match(
    id,
    /^[0-9a-f-]{36}$/
  );
});

test("duplicate reminders return null", async () => {
  const client = {
    async query() {
      return { rows: [] };
    },
  };

  assert.equal(
    await reserveReminder(client, reminder),
    null
  );
});

test("group class reminders are supported", async () => {
  const client = {
    async query(sql, values) {
      assert.equal(values[2], "group");
      return { rows: [{ id: values[0] }] };
    },
  };

  assert.ok(
    await reserveReminder(client, {
      ...reminder,
      sessionType: "group",
    })
  );
});

test("invalid session types are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      sessionType: "invalid",
    }),
    /Invalid reminder session type/
  );
});

test("invalid session IDs are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      sessionId: "0",
    }),
    /Invalid reminder reference/
  );
});

test("invalid recipient IDs are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      recipientId: "-1",
    }),
    /Invalid reminder reference/
  );
});

test("invalid dates are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      scheduledAt: "invalid",
    }),
    /Invalid reminder schedule/
  );
});

test("unsupported reminder intervals are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      minutes: 30,
    }),
    /Invalid reminder delivery rule/
  );
});

test("15-minute email reminders are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      minutes: 15,
      channel: "email",
    }),
    /Invalid reminder delivery rule/
  );
});

test("24-hour in-app reminders are rejected", async () => {
  await assert.rejects(
    reserveReminder(null, {
      ...reminder,
      minutes: 1440,
      channel: "in_app",
    }),
    /Invalid reminder delivery rule/
  );
});

test("database errors propagate to the transaction owner", async () => {
  const client = {
    async query() {
      throw new Error("Database unavailable");
    },
  };

  await assert.rejects(
    reserveReminder(client, reminder),
    /Database unavailable/
  );
});

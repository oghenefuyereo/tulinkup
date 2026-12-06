"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createHash, createHmac } = require("node:crypto");
const { Pool } = require("pg");

const socket = process.env.SESSION_NOTIFICATION_TEST_SOCKET;
if (!socket) {
  test("Session notification PostgreSQL integration", { skip: "Set SESSION_NOTIFICATION_TEST_SOCKET to a fresh local cluster" }, () => {});
} else {
  assert.ok(path.isAbsolute(socket));
  run();
}

function run() {
  const admin = new Pool({
    host: socket,
    port: 55439,
    user: "messaging_test_admin",
    database: "tulinkup_session_reminder_test",
    ssl: false,
  });
  const database = {
    async connect() {
      const client = await admin.connect();
      try {
        await client.query("SET ROLE tulinkup_backend");
        const release = client.release.bind(client);
        // Reset before handing the physical connection to a different caller.
        client.release = error => release(error || true);
        return client;
      } catch (error) {
        client.release(error);
        throw error;
      }
    },
    async query(...args) {
      const client = await this.connect();
      try {
        return await client.query(...args);
      } finally {
        client.release();
      }
    },
  };

  const dbPath = require.resolve("../src/config/db");
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: database };

  const express = require("express");
  const { WebhookReceiver } = require("livekit-server-sdk");
  const { queueDueSessionReminders } = require("../src/services/sessionReminderDeliveryService");
  const { runBookingEmailCycle } = require("../src/workers/bookingEmailWorker");
  const { registerClassroomStart, notifyMissedSessions } = require("../src/services/sessionAttendanceService");
  const { withSessionTransaction, lockClassroom } = require("../src/services/sessionNotificationEligibilityService");
  const { createLiveKitWebhookRouter } = require("../src/routes/liveKitWebhookRoutes");
  const { createSessionReminderWorker } = require("../src/workers/sessionReminderWorker");

  const scope = "http://localhost:3000";
  const room = "tulinkup-group-test-room";
  const secret = "local-signature-fixture";
  const key = "test-key";
  let scheduled;
  let server;

  before(async () => {
    process.env.FRONTEND_URL = scope;
    process.env.EMAIL_ENABLED = "true";
    process.env.SESSION_REMINDER_SCHEDULER_ENABLED = "true";
    process.env.LIVEKIT_ATTENDANCE_ENABLED = "true";

    const { rows: [db] } = await admin.query(
      `SELECT current_database() AS name,
        (SELECT count(*) FROM pg_tables WHERE schemaname = 'public')::int AS table_count`
    );
    assert.equal(db.name, "tulinkup_session_reminder_test");
    assert.equal(db.table_count, 0, "Use a new disposable test database");

    await admin.query(`
      CREATE TABLE users (
        id bigint PRIMARY KEY, role text NOT NULL, account_status text NOT NULL, email text NOT NULL
      );
      CREATE TABLE tutor_profiles (id bigint PRIMARY KEY, user_id bigint, approval_status text);
      CREATE TABLE bookings (
        id bigint PRIMARY KEY, tutor_id bigint, student_id bigint, status text,
        booking_date date, booking_time time, subject_name text, duration_minutes integer,
        hourly_rate_cents integer, total_price_cents integer, platform_commission_cents integer,
        tutor_earnings_cents integer, currency text, payment_status text
      );
      CREATE TABLE group_classes (
        id bigint PRIMARY KEY, tutor_id bigint, status text, title text, scheduled_at timestamptz,
        duration_minutes integer, minimum_students integer, maximum_students integer,
        price_cents integer, currency text
      );
      CREATE TABLE group_class_enrollments (
        class_id bigint, student_id bigint, enrollment_status text, price_cents integer,
        amount_paid_cents integer, currency text, payment_status text
      );
      CREATE TABLE live_sessions (
        id bigint PRIMARY KEY, session_type text, booking_id bigint, group_class_id bigint,
        room_name text, status text, started_at timestamptz, ended_at timestamptz
      );
      GRANT SELECT, UPDATE ON users, tutor_profiles, bookings,
        group_classes, group_class_enrollments, live_sessions TO tulinkup_backend;
    `);
    for (const file of [
      "010_booking_email_queue.sql", "013_in_app_notifications.sql",
      "014_booking_notifications.sql", "015_session_reminders.sql",
      "016_session_notifications_upgrade.sql",
    ]) {
      await admin.query(readFileSync(path.join(__dirname, "../migrations", file), "utf8"));
    }

    scheduled = new Date(Date.now() + 55 * 60_000);
    scheduled.setMilliseconds(0);
    await admin.query(`
      INSERT INTO users VALUES
        (1, 'tutor', 'active', 'tutor@example.invalid'),
        (2, 'student', 'active', 'student@example.invalid'),
        (3, 'student', 'active', 'absent@example.invalid'),
        (4, 'student', 'active', 'unpaid@example.invalid'),
        (5, 'student', 'active', 'unrelated@example.invalid');
      INSERT INTO tutor_profiles VALUES (10, 1, 'approved');
    `);
    await admin.query(
      `INSERT INTO session_notification_owner (scope) VALUES ($1)`, [scope]
    );
    await admin.query(
      `INSERT INTO bookings
       SELECT 11, 1, 2, 'accepted', t::date, t::time, 'Math', 60, 0, 0, 0, 0, 'CAD', 'not_required'
       FROM (SELECT $1::timestamptz AT TIME ZONE 'America/Toronto' AS t) AS schedule`,
      [scheduled]
    );
    await admin.query(
      `INSERT INTO group_classes VALUES (21, 1, 'published', 'Math class', $1, 60, 1, 10, 500, 'CAD')`,
      [scheduled]
    );
    await admin.query(`
      INSERT INTO group_class_enrollments VALUES
        (21, 2, 'confirmed', 500, 500, 'CAD', 'paid'),
        (21, 3, 'confirmed', 500, 500, 'CAD', 'paid'),
        (21, 4, 'confirmed', 500, 0, 'CAD', 'unpaid');
    `);

    const app = express();
    app.use("/webhook", createLiveKitWebhookRouter(database, new WebhookReceiver(key, secret)));
    server = await new Promise((resolve, reject) => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
      listener.on("error", reject);
    });
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await admin.end();
  });

  async function count(table, condition = "true") {
    return (await admin.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${condition}`)).rows[0].n;
  }

  test("scheduler defaults off and database ownership blocks another environment", async () => {
    process.env.SESSION_REMINDER_SCHEDULER_ENABLED = "false";
    const worker = createSessionReminderWorker({ query() { assert.fail("Disabled worker ran"); } });
    worker.start();
    await new Promise(resolve => setTimeout(resolve, 10));
    await worker.stop();
    process.env.SESSION_REMINDER_SCHEDULER_ENABLED = "true";

    process.env.FRONTEND_URL = "https://non-owner.example";
    await queueDueSessionReminders(database);
    assert.equal(await count("session_reminders"), 0);
    process.env.FRONTEND_URL = scope;
    await assert.rejects(database.query("UPDATE session_notification_owner SET scope = 'other'"), { code: "42501" });
    const client = await admin.connect();
    try {
      await client.query("SET ROLE authenticated");
      await assert.rejects(client.query("SELECT * FROM session_attendance"), { code: "42501" });
    } finally {
      await client.query("RESET ROLE");
      client.release();
    }
  });

  test("concurrent private and group scans reserve exactly one delivery per eligible recipient", async () => {
    const clockAt = minutes => () => new Date(+scheduled - minutes * 60_000);
    await queueDueSessionReminders(database, clockAt(1440));
    await Promise.all([
      queueDueSessionReminders(database, clockAt(55)),
      queueDueSessionReminders(database, clockAt(55)),
    ]);
    await queueDueSessionReminders(database, clockAt(15));
    assert.equal(await count("session_reminders"), 20);
    assert.equal(await count("session_reminders", "recipient_user_id = 4"), 0);
    assert.equal(await count("booking_email_queue"), 10);
    assert.equal(await count("in_app_notifications"), 10);

    await queueDueSessionReminders(database, clockAt(0));
    assert.equal(await count("session_reminders"), 20);
  });

  test("email worker skips stale, cancelled and refunded reminders before provider dispatch", async () => {
    await admin.query("UPDATE bookings SET status = 'cancelled' WHERE id = 11");
    await admin.query("UPDATE group_class_enrollments SET payment_status = 'refunded' WHERE student_id = 3");
    const deliveries = [];
    for (let i = 0; i < 10; i++) {
      await runBookingEmailCycle(database, async payload => {
        deliveries.push(payload);
        return { sent: true };
      });
    }
    assert.equal(await count("booking_email_queue", "status = 'skipped'"), 8);
    assert.equal(await count("booking_email_queue", "status = 'sent'"), 2);
    assert.deepEqual(deliveries.map(row => row.to).sort(), ["student@example.invalid", "tutor@example.invalid"]);
    assert.equal(new Set(deliveries.map(row => row.idempotencyKey)).size, 2);
    await admin.query("UPDATE group_class_enrollments SET payment_status = 'paid' WHERE student_id = 3");
  });

  async function webhook(event, identity, at, tamper = false, roomName = room) {
    const body = JSON.stringify({
      event, room: { name: roomName }, participant: identity ? { identity } : undefined,
      createdAt: String(Math.floor(+at / 1000)),
    });
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = {
      iss: key, exp: Math.floor(Date.now() / 1000) + 60,
      sha256: createHash("sha256").update(body).digest("base64"),
    };
    const signed = `${encode({ alg: "HS256" })}.${encode(claims)}`;
    const token = `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
    return fetch(`http://127.0.0.1:${server.address().port}/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/webhook+json", Authorization: token },
      body: tamper ? body + " " : body,
    });
  }

  test("classroom start and signed attendance notify eligible users without duplicates", async () => {
    const now = new Date();
    await admin.query("UPDATE group_classes SET scheduled_at = $1, status = 'live' WHERE id = 21",
      [new Date(+now - 20 * 60_000)]);
    await admin.query(
      `INSERT INTO live_sessions VALUES (1, 'group', NULL, 21, $1, 'live', $2, NULL)`,
      [room, new Date(+now - 20 * 60_000)]
    );
    await withSessionTransaction(database, async client => {
      const classroom = await lockClassroom(client, "group", 21);
      await registerClassroomStart(client, "group", classroom, { room_name: room });
    });
    assert.equal(await count("in_app_notifications", "event_type = 'classroom_started_student'"), 2);

    const joined = new Date(+now - 10 * 60_000);
    assert.equal((await webhook("participant_joined", "2", joined, true)).status, 401);
    assert.equal(await count("session_attendance"), 0);
    assert.equal((await webhook("participant_joined", "5", joined)).status, 204);
    assert.equal(await count("session_attendance"), 0);
    assert.equal((await webhook("participant_joined", "2", joined)).status, 204);
    assert.equal((await webhook("participant_joined", "2", joined)).status, 204);
    assert.equal((await webhook("participant_joined", "1", joined)).status, 204);
    assert.equal(await count("session_attendance"), 2);
    assert.equal(await count("in_app_notifications", "event_type = 'classroom_student_joined_tutor'"), 1);
  });

  test("missed-session notice needs verified room completion and opposite-role attendance", async () => {
    await notifyMissedSessions(database);
    assert.equal(await count("in_app_notifications", "event_type = 'session_missed_student'"), 0);
    assert.equal((await webhook("room_finished", null, new Date())).status, 204);
    const afterGrace = new Date(Date.now() + 90 * 60_000);
    await Promise.all([
      notifyMissedSessions(database, afterGrace),
      notifyMissedSessions(database, afterGrace),
    ]);
    assert.equal(await count("in_app_notifications", "event_type = 'session_missed_student' AND recipient_user_id = 3"), 1);
    assert.equal(await count("in_app_notifications", "event_type = 'session_missed_student' AND recipient_user_id <> 3"), 0);
    assert.equal(await count("in_app_notifications", "event_type = 'session_missed_tutor'"), 0);
  });

  test("private classroom start and student media attendance support tutor missed-session notices", async () => {
    const privateRoom = "tulinkup-private-test-room";
    const now = new Date();
    const start = new Date(+now - 20 * 60_000);
    await admin.query(
      `UPDATE bookings SET status = 'accepted',
         booking_date = ($1::timestamptz AT TIME ZONE 'America/Toronto')::date,
         booking_time = ($1::timestamptz AT TIME ZONE 'America/Toronto')::time
       WHERE id = 11`,
      [start]
    );
    await admin.query(
      `INSERT INTO live_sessions VALUES (2, 'one_on_one', 11, NULL, $1, 'live', $2, NULL)`,
      [privateRoom, start]
    );
    await withSessionTransaction(database, async client => {
      const classroom = await lockClassroom(client, "one_on_one", 11);
      await registerClassroomStart(client, "one_on_one", classroom, { room_name: privateRoom });
    });

    assert.equal(await count("in_app_notifications", "event_type = 'classroom_started_student'"), 3);
    assert.equal((await webhook("participant_connection_aborted", "1", now, false, privateRoom)).status, 204);
    assert.equal((await webhook("participant_joined", "2", now, false, privateRoom)).status, 204);
    assert.equal((await webhook("room_finished", null, now, false, privateRoom)).status, 204);
    assert.equal(await count("in_app_notifications", "event_type = 'classroom_student_joined_tutor'"), 2);

    await notifyMissedSessions(database, new Date(+now + 90 * 60_000));
    assert.equal(await count("in_app_notifications", "event_type = 'session_missed_tutor' AND recipient_user_id = 1"), 1);
  });

}

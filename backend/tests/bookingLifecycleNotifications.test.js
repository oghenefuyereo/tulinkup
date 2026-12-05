"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { enqueueBookingNotification } = require("../src/services/inAppNotificationService");
const { enqueuePrivateBookingEmail } = require("../src/services/bookingEmailQueueService");

process.env.FRONTEND_URL = "https://tulinkup-staging.vercel.app";
process.env.EMAIL_ENABLED = "true";
const booking = { id: "8", student_id: "11", tutor_id: "18" };
const student = { id: "11", full_name: "Sample Student", email: "student@example.invalid", role: "student", account_status: "active" };
const tutor = { id: "18", full_name: "Sample Tutor", email: "tutor@example.invalid", role: "tutor", account_status: "active" };

function mockClient(users = [student, tutor]) {
  const jobs = [], notices = [];
  return {
    jobs, notices,
    async query(sql, args) {
      if (sql.includes("FROM public.users")) return { rows: users };
      if (sql.includes("FROM public.bookings")) return { rows: [{ date: "2026-12-05", time: "19:00:00" }] };
      if (sql.includes("INSERT INTO public.booking_email_queue")) {
        jobs.push({ scope: args[1], userId: args[2], payload: JSON.parse(args[3]) });
      } else {
        assert.match(sql, /INSERT INTO public\.in_app_notifications/);
        notices.push({ userId: args[1], scope: args[2], event: args[3] });
      }
      return { rowCount: 1 };
    },
  };
}

test("booking requests send the tutor a pending request email, not an approval", async () => {
  const db = mockClient();
  await enqueuePrivateBookingEmail(db, booking, "requested");
  assert.equal(db.jobs.length, 1);
  assert.equal(db.jobs[0].userId, tutor.id);
  assert.equal(db.jobs[0].payload.to, tutor.email);
  assert.match(db.jobs[0].payload.subject, /booking request/i);
  assert.match(db.jobs[0].payload.text, /dashboard\/tutor/);
  assert.match(db.jobs[0].payload.text, /accept or decline/);
});

test("accepted, declined and cancelled bookings email both participants", async () => {
  for (const event of ["accepted", "declined", "cancelled"]) {
    const db = mockClient();
    await enqueuePrivateBookingEmail(db, booking, event);
    assert.deepEqual(db.jobs.map(job => job.userId), [student.id, tutor.id]);
    assert.match(db.jobs[0].payload.text, /dashboard\/student/);
    assert.match(db.jobs[1].payload.text, /dashboard\/tutor/);
  }
});

test("each lifecycle transition creates exactly one role-specific notification per participant", async () => {
  for (const event of ["requested", "accepted", "declined", "cancelled", "completed"]) {
    const db = mockClient();
    await enqueueBookingNotification(db, booking, event);
    assert.deepEqual(db.notices, [
      { userId: "11", scope: process.env.FRONTEND_URL, event: "booking_" + event + "_student" },
      { userId: "18", scope: process.env.FRONTEND_URL, event: "booking_" + event + "_tutor" },
    ]);
  }
});

test("notification recipient IDs and event names must be valid", async () => {
  const db = mockClient();
  await assert.rejects(enqueueBookingNotification(db, booking, "invalid"));
  await assert.rejects(enqueueBookingNotification(db, { ...booking, tutor_id: "0" }, "requested"));
  assert.equal(db.notices.length, 0);
});

test("disabled email never disables in-app notices", async () => {
  process.env.EMAIL_ENABLED = "false";
  try {
    const db = mockClient();
    await enqueuePrivateBookingEmail(db, booking, "requested");
    await enqueueBookingNotification(db, booking, "requested");
    assert.equal(db.jobs.length, 0);
    assert.equal(db.notices.length, 2);
  } finally { process.env.EMAIL_ENABLED = "true"; }
});

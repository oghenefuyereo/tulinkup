"use strict";

const { randomUUID } = require("node:crypto");
const { isValidEmail } = require("./emailService");
const {
  bookingConfirmationEmail,
  bookingCancellationEmail,
  bookingRequestEmail,
  bookingDeclinedEmail,
  tutorApprovalDecisionEmail,
  accountStatusEmail,
  sessionReminderEmail,
} = require("./emailTemplateService");

function emailEnabled() {
  return process.env.EMAIL_ENABLED === "true";
}

function emailScope() {
  return new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin;
}

async function getUsers(client, ids) {
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    `SELECT id, full_name, email, role, account_status
     FROM public.users WHERE id = ANY($1::bigint[])`,
    [ids]
  );
  return new Map(rows.map(user => [String(user.id), user]));
}

const nameOf = user => user?.full_name || "TuLinkUp member";

async function enqueue(client, user, details, event) {
  if (!user || user.account_status !== "active" ||
      !["student", "tutor"].includes(user.role) || !isValidEmail(user.email)) return;
  const template = {
    confirmed: bookingConfirmationEmail,
    cancelled: bookingCancellationEmail,
    requested: bookingRequestEmail,
    declined: bookingDeclinedEmail,
  }[event];
  if (!template) throw new Error("Invalid booking email event.");
  const payload = {
    to: user.email,
    ...template({ ...details, role: user.role, name: nameOf(user) }),
  };
  await client.query(
    `INSERT INTO public.booking_email_queue (id, scope, recipient_user_id, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [randomUUID(), emailScope(), user.id, JSON.stringify(payload)]
  );
}

async function enqueuePrivateBookingEmail(client, booking, status) {
  if (!emailEnabled()) return;
  if (!["requested", "accepted", "cancelled", "declined"].includes(status)) return;
  const users = await getUsers(client, [booking.student_id, booking.tutor_id]);
  const student = users.get(String(booking.student_id));
  const tutor = users.get(String(booking.tutor_id));
  // Preserve the database's booking date and wall-clock time.
  const { rows } = await client.query(
    `SELECT booking_date::text AS date, booking_time::text AS time
     FROM public.bookings WHERE id = $1`, [booking.id]
  );
  const details = {
    kind: "private",
    studentName: nameOf(student),
    tutorName: nameOf(tutor),
    sessionTitle: "One-on-one tutoring",
    sessionDate: rows[0].date,
    sessionTime: rows[0].time + " ET",
  };
  const event = status === "accepted" ? "confirmed" : status;
  if (status !== "requested") await enqueue(client, student, details, event);
  await enqueue(client, tutor, details, event);
}

function groupDetails(groupClass, student, tutor, kind) {
  const iso = new Date(groupClass.scheduled_at).toISOString();
  return {
    kind,
    studentName: student ? nameOf(student) : "All enrolled students",
    tutorName: nameOf(tutor),
    sessionTitle: groupClass.title || "Group tutoring class",
    sessionDate: iso.slice(0, 10),
    sessionTime: iso.slice(11, 16) + " UTC",
  };
}

async function enqueueGroupEnrollmentEmail(client, groupClass, enrollment, event) {
  if (!emailEnabled()) return;
  const users = await getUsers(client, [enrollment.student_id, groupClass.tutor_id]);
  const student = users.get(String(enrollment.student_id));
  const tutor = users.get(String(groupClass.tutor_id));
  const details = groupDetails(groupClass, student, tutor, "enrollment");
  await enqueue(client, student, details, event);
  await enqueue(client, tutor, details, event);
}

async function enqueueGroupCancellationEmail(client, groupClass, enrollments) {
  if (!emailEnabled()) return;
  const studentIds = [...new Set(enrollments.map(row => String(row.student_id)))];
  const users = await getUsers(client, [...studentIds, groupClass.tutor_id]);
  const tutor = users.get(String(groupClass.tutor_id));
  for (const id of studentIds) {
    const student = users.get(id);
    await enqueue(client, student, groupDetails(groupClass, student, tutor, "class"), "cancelled");
  }
  await enqueue(client, tutor, groupDetails(groupClass, null, tutor, "class"), "cancelled");
}

// Queue one notification inside the administrator's approval transaction.
async function enqueueTutorApprovalEmail(client, userId, status, educatorWorkspace = false) {
  if (!emailEnabled() || !["approved", "rejected"].includes(status)) return;

  const users = await getUsers(client, [userId]);
  const tutor = users.get(String(userId));
  if (!tutor || tutor.role !== (educatorWorkspace ? "student" : "tutor") ||
      tutor.account_status !== "active" || !isValidEmail(tutor.email)) return;

  const payload = {
    to: tutor.email,
    ...tutorApprovalDecisionEmail({ name: nameOf(tutor), status, educatorWorkspace }),
  };
  await client.query(
    `INSERT INTO public.booking_email_queue (id, scope, recipient_user_id, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [randomUUID(), emailScope(), tutor.id, JSON.stringify(payload)]
  );
}

async function enqueueSessionReminderEmail(client, reminderId, user, details) {
  const payload = { to: user.email, ...sessionReminderEmail({ ...details, role: user.role }) };
  await client.query(
    `INSERT INTO public.booking_email_queue (id, scope, recipient_user_id, payload, reminder_id)
     VALUES ($1, $2, $3, $4::jsonb, $1)`,
    [reminderId, emailScope(), user.id, JSON.stringify(payload)]
  );
}

async function enqueueAccountStatusEmail(client, userId, status) {
  if (!emailEnabled()) return;

  const users = await getUsers(client, [userId]);
  const user = users.get(String(userId));

  if (!user || !["student", "tutor"].includes(user.role) ||
      user.account_status !== status || !isValidEmail(user.email)) return;

  const payload = {
    to: user.email,
    ...accountStatusEmail({ status }),
    accountStatusNotice: status
  };

  await client.query(
    `INSERT INTO public.booking_email_queue
       (id, scope, recipient_user_id, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [randomUUID(), emailScope(), user.id, JSON.stringify(payload)]
  );
}

module.exports = {
  enqueueAccountStatusEmail,
  enqueueSessionReminderEmail,
  enqueueTutorApprovalEmail,
  emailEnabled, emailScope, enqueuePrivateBookingEmail,
  enqueueGroupEnrollmentEmail, enqueueGroupCancellationEmail,
};

"use strict";

const { randomUUID } = require("node:crypto");

function notificationScope() {
  return new URL(process.env.FRONTEND_URL || "http://localhost:3000").origin;
}

function assertUserId(id) {
  if (!/^[1-9]\d{0,18}$/.test(String(id)) ||
      BigInt(id) > 9223372036854775807n ||
      (typeof id === "number" && !Number.isSafeInteger(id))) {
    throw new Error("Invalid recipient.");
  }
  return String(id);
}

function validNotificationId(id) {
  return typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
}

async function enqueueSessionNotification(client, userId, eventType) {
  await client.query(
    `INSERT INTO public.in_app_notifications
       (id, recipient_user_id, scope, event_type)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), assertUserId(userId), notificationScope(), eventType]
  );
}

// Called in the same transaction as the approved/rejected tutor profile.
async function enqueueTutorApprovalNotification(client, userId, status) {
  if (!["approved", "rejected"].includes(status)) throw new Error("Invalid decision.");
  await client.query(
    `INSERT INTO public.in_app_notifications
       (id, recipient_user_id, scope, event_type)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), assertUserId(userId), notificationScope(), "tutor_" + status]
  );
}

// The recipient comes from authenticated middleware, never a request parameter.
async function listNotifications(database, userId) {
  const result = await database.query(
    `SELECT
      (SELECT count(*)::int FROM public.in_app_notifications
       WHERE recipient_user_id=$1 AND scope=$2 AND read_at IS NULL) AS unread_count,
      COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY (n.read_at IS NULL) DESC, n.created_at DESC, n.id DESC)
        FROM (SELECT id, event_type, created_at, read_at, course_id
              FROM public.in_app_notifications
              WHERE recipient_user_id=$1 AND scope=$2
              ORDER BY (read_at IS NULL) DESC, created_at DESC, id DESC LIMIT 30) n
      ), '[]'::jsonb) AS notifications`,
    [assertUserId(userId), notificationScope()]
  );
  return { unreadCount: result.rows[0].unread_count, notifications: result.rows[0].notifications };
}

async function markNotificationRead(database, userId, id) {
  if (!validNotificationId(id)) return false;
  const result = await database.query(
    `UPDATE public.in_app_notifications
     SET read_at=COALESCE(read_at, now())
     WHERE recipient_user_id=$1 AND scope=$2 AND id=$3::uuid
     RETURNING id`,
    [assertUserId(userId), notificationScope(), id]
  );
  return result.rowCount === 1;
}

// Call only inside the transaction that created or updated the booking.
async function enqueueBookingNotification(client, booking, event) {
  if (!["requested", "accepted", "declined", "cancelled", "completed"].includes(event)) {
    throw new Error("Invalid booking notification event.");
  }
  const recipients = [
    [assertUserId(booking.student_id), "student"],
    [assertUserId(booking.tutor_id), "tutor"],
  ];
  for (const [id, role] of recipients) {
    await client.query(
      `INSERT INTO public.in_app_notifications
         (id, recipient_user_id, scope, event_type)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), id, notificationScope(), "booking_" + event + "_" + role]
    );
  }
}

async function enqueueAccountStatusNotification(client, userId, status) {
  const events = {
    active: "account_reactivated",
    suspended: "account_suspended",
    removed: "account_removed"
  };

  if (!Object.hasOwn(events, status)) {
    throw new Error("Invalid account status.");
  }

  await enqueueSessionNotification(client, userId, events[status]);
}

module.exports = { enqueueAccountStatusNotification, enqueueSessionNotification, enqueueBookingNotification, enqueueTutorApprovalNotification, listNotifications, markNotificationRead, validNotificationId };

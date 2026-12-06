"use strict";

const {
  lockClassroom,
  lockEligibleRecipients,
  ownsSessionNotifications,
  withSessionTransaction,
} = require("./sessionNotificationEligibilityService");
const { validateTutorId } = require("./tutorEligibilityService");
const { reminderScope } = require("./sessionReminderService");
const { enqueueSessionNotification } = require("./inAppNotificationService");
const { CLASSROOM_GRACE_MINUTES } = require("../utils/sessionReminderTiming");

const WEBHOOK_SETTLE_MS = 10 * 60_000;

function attendanceEnabled() {
  return process.env.LIVEKIT_ATTENDANCE_ENABLED === "true";
}

// Register the room and queue notices in the classroom start transaction.
async function registerClassroomStart(client, type, classroom, session) {
  if (!attendanceEnabled()) return;
  const scope = reminderScope();
  if (!await ownsSessionNotifications(client, scope)) return;

  await client.query(
    `INSERT INTO public.session_attendance_rooms
       (room_name, scope, session_type, session_reference_id, scheduled_at, closes_at)
     VALUES ($1, $2, $3, $4, $5, $5::timestamptz + $6::integer * interval '1 minute')`,
    [
      session.room_name,
      scope,
      type,
      classroom.id,
      classroom.scheduled_at,
      classroom.duration_minutes + CLASSROOM_GRACE_MINUTES,
    ]
  );

  const users = await lockEligibleRecipients(client, type, classroom);
  for (const user of users) {
    if (user.role === "student") {
      await enqueueSessionNotification(client, user.id, "classroom_started_student");
    }
  }
}

async function loadTrackedClassroom(client, roomName, scope) {
  const { rows: [reference] } = await client.query(
    `SELECT session_type, session_reference_id FROM public.session_attendance_rooms
     WHERE room_name = $1 AND scope = $2 AND finalized_at IS NULL`,
    [roomName, scope]
  );
  if (!reference) return null;

  // Match the classroom controller's lock order.
  const type = reference.session_type;
  const classroom = await lockClassroom(client, type, reference.session_reference_id);
  const statuses = type === "one_on_one"
    ? ["accepted", "completed"]
    : ["live", "completed"];
  if (!statuses.includes(classroom?.status)) return null;

  const column = type === "one_on_one" ? "booking_id" : "group_class_id";
  const { rows: [room] } = await client.query(
    `SELECT a.*, s.started_at, s.ended_at
     FROM public.session_attendance_rooms a
     JOIN public.live_sessions s ON s.room_name = a.room_name
       AND s.session_type = a.session_type AND s.${column} = a.session_reference_id
     WHERE a.room_name = $1 AND a.scope = $2 AND a.finalized_at IS NULL
       AND s.status IN ('live', 'completed') AND s.started_at IS NOT NULL
     FOR UPDATE OF a`,
    [roomName, scope]
  );
  if (
    !room ||
    new Date(room.scheduled_at).getTime() !== new Date(classroom.scheduled_at).getTime()
  ) {
    return null;
  }
  return { type, classroom, room };
}

async function isClassroomStudent(client, type, classroom, userId) {
  if (type === "one_on_one") {
    return String(classroom.student_id) === userId;
  }

  const { rowCount } = await client.query(
    `SELECT id FROM public.users WHERE id = $2
     AND EXISTS (SELECT 1 FROM public.group_class_enrollments
       WHERE class_id = $1 AND student_id = $2)`,
    [classroom.id, userId]
  );
  return rowCount === 1;
}

async function recordVerifiedAttendance(database, event, now = new Date()) {
  const { event: name, room, participant, createdAt } = event;
  if (
    !["participant_joined", "room_finished"].includes(name) ||
    !room?.name ||
    !room.name.startsWith("tulinkup-") ||
    room.name.length > 100
  ) {
    return;
  }

  const eventTime = Number(createdAt) * 1000;
  if (
    !Number.isSafeInteger(eventTime) ||
    eventTime <= 0 ||
    eventTime > now.getTime() + 30_000
  ) {
    return;
  }

  let userId;
  if (name === "participant_joined") {
    try {
      userId = validateTutorId(participant?.identity);
    } catch {
      return;
    }
  }

  const scope = reminderScope();
  await withSessionTransaction(database, async client => {
    if (!await ownsSessionNotifications(client, scope)) return;
    const tracked = await loadTrackedClassroom(client, room.name, scope);
    if (!tracked) return;

    const { type, classroom, room: record } = tracked;
    // LiveKit timestamps are rounded to seconds.
    const startedAt = new Date(record.started_at).getTime();
    if (eventTime < Math.floor(startedAt / 1000) * 1000) return;
    if (name === "room_finished") {
      await client.query(
        `UPDATE public.session_attendance_rooms
         SET observed_finished_at = GREATEST(observed_finished_at, $2::timestamptz)
         WHERE room_name = $1 AND finalized_at IS NULL`,
        [room.name, new Date(eventTime)]
      );
      return;
    }

    const closesAt = new Date(record.closes_at).getTime();
    const endedAt = record.ended_at ? new Date(record.ended_at).getTime() : Infinity;
    if (eventTime >= closesAt || eventTime > endedAt) return;

    const isTutor = String(classroom.tutor_id) === userId;
    const isStudent = !isTutor && await isClassroomStudent(
      client,
      type,
      classroom,
      userId
    );
    if (!isTutor && !isStudent) return;

    const joinedAt = new Date(eventTime);
    const { rowCount } = await client.query(
      `INSERT INTO public.session_attendance (room_name, user_id, joined_at)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [room.name, userId, joinedAt]
    );
    // A reconnect can show that the room reopened after its last closure.
    await client.query(
      `UPDATE public.session_attendance_rooms
       SET last_observed_join_at = GREATEST(last_observed_join_at, $2::timestamptz)
       WHERE room_name = $1`,
      [room.name, joinedAt]
    );

    if (rowCount && isStudent && !record.ended_at && now.getTime() < closesAt) {
      const users = await lockEligibleRecipients(client, type, classroom);
      if (users.some(user => String(user.id) === userId)) {
        await enqueueSessionNotification(
          client,
          classroom.tutor_id,
          "classroom_student_joined_tutor"
        );
      }
    }
  });
}

// Only report missing attendance when someone in the opposite role joined.
async function enqueueMissedSessionNotifications(client, { type, classroom, room }) {
  const { rows } = await client.query(
    "SELECT user_id FROM public.session_attendance WHERE room_name = $1",
    [room.room_name]
  );
  const attended = new Set(rows.map(record => String(record.user_id)));
  const users = await lockEligibleRecipients(client, type, classroom);
  const rolesPresent = new Set(
    users.filter(user => attended.has(String(user.id))).map(user => user.role)
  );

  for (const user of users) {
    const otherRole = user.role === "student" ? "tutor" : "student";
    if (!attended.has(String(user.id)) && rolesPresent.has(otherRole)) {
      await enqueueSessionNotification(client, user.id, `session_missed_${user.role}`);
    }
  }
}

async function notifyMissedSessions(database, now = new Date(), shouldContinue = () => true) {
  if (!attendanceEnabled()) return;
  const scope = reminderScope();
  if (!await ownsSessionNotifications(database, scope)) return;

  const cutoff = new Date(now.getTime() - WEBHOOK_SETTLE_MS);
  const { rows } = await database.query(
    `SELECT room_name FROM public.session_attendance_rooms
     WHERE scope = $1 AND finalized_at IS NULL AND observed_finished_at IS NOT NULL
       AND GREATEST(closes_at, observed_finished_at) <= $2::timestamptz
     ORDER BY closes_at`,
    [scope, cutoff]
  );

  for (const { room_name: roomName } of rows) {
    if (!shouldContinue()) break;
    await withSessionTransaction(database, async client => {
      const tracked = await loadTrackedClassroom(client, roomName, scope);
      if (tracked) {
        const { room } = tracked;
        const finishedAt = new Date(room.observed_finished_at).getTime();
        const closesAt = new Date(room.closes_at).getTime();
        const lastJoinAt = new Date(room.last_observed_join_at).getTime();
        if (Math.max(closesAt, finishedAt) > cutoff.getTime() || lastJoinAt > finishedAt) {
          return;
        }

        const scheduledAt = new Date(room.scheduled_at).getTime();
        const graceEndsAt = scheduledAt + CLASSROOM_GRACE_MINUTES * 60_000;
        if (finishedAt >= graceEndsAt) {
          await enqueueMissedSessionNotifications(client, tracked);
        }
      }

      await client.query(
        `UPDATE public.session_attendance_rooms SET finalized_at = $3
         WHERE room_name = $1 AND scope = $2 AND finalized_at IS NULL
           AND GREATEST(closes_at, observed_finished_at) <= $4::timestamptz`,
        [roomName, scope, now, cutoff]
      );
    });
  }
}

module.exports = {
  attendanceEnabled,
  notifyMissedSessions,
  recordVerifiedAttendance,
  registerClassroomStart,
};

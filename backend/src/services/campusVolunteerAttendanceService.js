"use strict";

const { validId } = require("./campusDirectoryService");

const {
  campusRoomNamespace,
  bookingFromRoom
} = require("./campusClassroomLifecycle");

const EVENT_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function campusAttendanceEnabled() {
  return process.env.CAMPUS_VOLUNTEER_ATTENDANCE_ENABLED === "true";
}

function safeSid(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// Call only after LiveKit webhook signature verification.
async function recordVerifiedCampusAttendance(
  database,
  event,
  {
    authorizedJoin = false,
    namespace = campusRoomNamespace(),
    enabled = campusAttendanceEnabled(),
    now = Date.now()
  } = {}
) {
  if (
    !enabled ||
    !event ||
    !["participant_joined", "participant_left"].includes(event.event)
  ) return false;

  if (event.event === "participant_joined" && authorizedJoin !== true) {
    return false;
  }

  const bookingId = bookingFromRoom(event.room?.name, namespace);
  const participantId = validId(event.participant?.identity);

  if (
    !bookingId ||
    !participantId ||
    typeof event.id !== "string" ||
    !EVENT_UUID.test(event.id) ||
    !safeSid(event.room?.sid) ||
    !safeSid(event.participant?.sid)
  ) return false;

  if (!["bigint", "number", "string"].includes(typeof event.createdAt)) {
    return false;
  }

  if (
    typeof event.createdAt === "string" &&
    !/^\d+$/.test(event.createdAt)
  ) return false;

  const timestamp = Number(event.createdAt) * 1000;

  if (
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    timestamp > now + 30000
  ) return false;

  const { rows } = await database.query(
    `SELECT public.record_campus_classroom_attendance(
       $1::uuid,
       $2::uuid,
       $3::bigint,
       $4::text,
       $5::text,
       $6::text,
       $7::timestamptz
     ) AS recorded`,
    [
      bookingId,
      event.id,
      participantId,
      event.room.sid,
      event.participant.sid,
      event.event,
      new Date(timestamp).toISOString()
    ]
  );

  return rows[0]?.recorded === true;
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function createCampusVolunteerActivityService({ database }) {
  async function getActivity(actorId, input = {}) {
    const actor = validId(actorId);

    if (!actor) throw fault("Student account required.", 403);

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(key => key !== "page")
    ) {
      throw fault("Invalid volunteer activity filters.");
    }

    const rawPage = input.page ?? "1";

    if (
      typeof rawPage !== "string" ||
      !/^[1-9][0-9]{0,3}$/.test(rawPage) ||
      Number(rawPage) > 1000
    ) {
      throw fault("Invalid activity page.");
    }

    const page = Number(rawPage);

    let result;

    try {
      result = await database.query(
        `SELECT public.campus_volunteer_activity(
           $1::bigint, $2::integer
         ) AS result`,
        [actor, page]
      );
    } catch (error) {
      if (error.code === "CV001") {
        throw fault("Volunteer activity is unavailable.", 403);
      }

      if (error.code === "CV002") {
        throw fault("Invalid activity request.");
      }

      throw error;
    }

    const data = result.rows[0]?.result;

    if (
      !data ||
      data.page !== page ||
      !safeCount(data.verifiedSeconds) ||
      !safeCount(data.verifiedSessions) ||
      !safeCount(data.studentsHelped) ||
      !safeCount(data.approvedTopics) ||
      !Array.isArray(data.sessions) ||
      data.sessions.length > 20
    ) {
      throw fault("Unable to verify volunteer activity.", 503);
    }

    return {
      enabled: true,
      activity: {
        verifiedSeconds: data.verifiedSeconds,
        verifiedSessions: data.verifiedSessions,
        studentsHelped: data.studentsHelped,
        approvedTopics: data.approvedTopics,
        page,
        hasMore: data.hasMore === true,

        sessions: data.sessions.map(session => {
          if (!safeCount(session.verifiedSeconds)) {
            throw fault("Invalid attendance record.", 503);
          }

          return {
            bookingId: session.bookingId,
            topicName: session.topicName,
            courseCode: session.courseCode,
            institutionName: session.institutionName,
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            durationMinutes: session.durationMinutes,
            verifiedSeconds: session.verifiedSeconds,
            freeOfCharge: true
          };
        })
      }
    };
  }

  return { getActivity };
}

module.exports = {
  campusAttendanceEnabled,
  recordVerifiedCampusAttendance,
  createCampusVolunteerActivityService
};

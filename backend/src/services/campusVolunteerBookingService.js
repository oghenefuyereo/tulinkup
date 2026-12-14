"use strict";

const { randomUUID } = require("node:crypto");
const { validId } = require("./campusDirectoryService");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function ownFields(input, fields) {
  return input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).length === fields.length &&
    fields.every(field => Object.hasOwn(input, field));
}

function userId(value) {
  const id = validId(value);

  if (!id) throw fault("Student account required.", 403);

  return id;
}

function validDate(value) {
  if (typeof value !== "string" ||
      !/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function validStart(value) {
  if (typeof value !== "string" || value.length !== 24) {
    return false;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime()) &&
    date.toISOString() === value;
}

function mapDatabaseError(error) {
  const errors = {
    CV001: [403, "Volunteer or campus membership is unavailable."],
    CV002: [400, "Invalid booking request or date."],
    CV003: [409, "The selected time or booking status has changed."],
    CV004: [429, "Volunteer booking request limit reached."],
    CV005: [404, "Volunteer booking not found."],
    "23P01": [409, "This time is already reserved."],
    "23505": [409, "The booking already exists."]
  };

  if (Object.hasOwn(errors, error.code)) {
    const [status, message] = errors[error.code];
    return fault(message, status);
  }

  return error;
}

function createCampusVolunteerBookingService({ database }) {
  async function execute(sql, values) {
    try {
      return await database.query(sql, values);
    } catch (error) {
      throw mapDatabaseError(error);
    }
  }

  async function listSlots(actorId, input) {
    const actor = userId(actorId);

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(
        key => !["applicationId", "date", "duration"].includes(key)
      ) ||
      typeof input.applicationId !== "string" ||
      !UUID.test(input.applicationId) ||
      (input.date !== undefined && !validDate(input.date))
    ) {
      throw fault("Invalid availability filters.");
    }

    const duration = input.duration ?? "30";

    if (!["30", "60"].includes(duration)) {
      throw fault("Invalid session duration.");
    }

    const { rows } = await execute(
      `SELECT public.list_campus_volunteer_booking_slots(
         $1::bigint, $2::uuid, $3::date, $4::integer
       ) AS result`,
      [
        actor,
        input.applicationId,
        input.date ?? null,
        Number(duration)
      ]
    );

    const data = rows[0]?.result;

    if (!data || !Array.isArray(data.slots)) {
      throw fault("Unable to retrieve availability.", 503);
    }

    return {
      availability: {
        applicationId: data.applicationId,
        volunteerName: data.volunteerName,
        institutionName: data.institutionName,
        topicName: data.topicName,
        courseCode: data.courseCode,
        timeZone: data.timeZone,
        date: data.date,
        durationMinutes: data.durationMinutes,
        freeOfCharge: true,
        slots: data.slots.map(slot => ({
          startsAt: new Date(slot.startsAt).toISOString()
        }))
      }
    };
  }

  async function createBooking(actorId, input) {
    const actor = userId(actorId);

    if (
      !ownFields(input, ["applicationId", "startsAt", "durationMinutes"]) ||
      typeof input.applicationId !== "string" ||
      !UUID.test(input.applicationId) ||
      !validStart(input.startsAt) ||
      ![30, 60].includes(input.durationMinutes)
    ) {
      throw fault("Invalid volunteer booking.");
    }

    const bookingId = randomUUID();

    const { rows } = await execute(
      `SELECT public.create_campus_volunteer_booking(
         $1::uuid, $2::bigint, $3::uuid,
         $4::timestamptz, $5::integer
       ) AS booking_id`,
      [
        bookingId,
        actor,
        input.applicationId,
        input.startsAt,
        input.durationMinutes
      ]
    );

    if (rows[0]?.booking_id !== bookingId) {
      throw fault("Unable to confirm booking creation.", 503);
    }

    return {
      bookingId,
      status: "pending"
    };
  }

  async function listBookings(actorId, input = {}) {
    const actor = userId(actorId);

    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).some(key => key !== "page")
    ) {
      throw fault("Invalid booking filters.");
    }

    const rawPage = input.page ?? "1";

    if (
      typeof rawPage !== "string" ||
      !/^[1-9][0-9]{0,3}$/.test(rawPage) ||
      Number(rawPage) > 1000
    ) {
      throw fault("Invalid page.");
    }

    const page = Number(rawPage);

    const { rows } = await execute(
      `SELECT
         b.booking_id, b.student_id, b.volunteer_id,
         b.topic_name, b.course_code,
         b.starts_at, b.ends_at, b.duration_minutes,
         b.status, b.requested_at,
         i.name AS institution_name,
         student.full_name AS student_name,
         volunteer.full_name AS volunteer_name
       FROM public.campus_volunteer_bookings b
       JOIN public.campus_institutions i
         ON i.id = b.institution_id
       JOIN public.users student
         ON student.id = b.student_id
       JOIN public.users volunteer
         ON volunteer.id = b.volunteer_id
       WHERE b.student_id = $1 OR b.volunteer_id = $1
       ORDER BY
         CASE WHEN b.status IN ('pending', 'accepted')
           AND b.starts_at > NOW() THEN 0 ELSE 1 END,
         CASE WHEN b.status IN ('pending', 'accepted')
           AND b.starts_at > NOW() THEN b.starts_at END ASC,
         b.starts_at DESC,
         b.booking_id DESC
       LIMIT 51 OFFSET $2`,
      [actor, (page - 1) * 50]
    );

    return {
      page,
      hasMore: rows.length > 50,
      bookings: rows.slice(0, 50).map(row => ({
        bookingId: row.booking_id,
        institutionName: row.institution_name,
        topicName: row.topic_name,
        courseCode: row.course_code,
        studentName: row.student_name,
        volunteerName: row.volunteer_name,
        participantRole: String(row.student_id) === String(actor)
          ? "student"
          : "volunteer",
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        durationMinutes: row.duration_minutes,
        status: row.status,
        requestedAt: row.requested_at,
        freeOfCharge: true
      }))
    };
  }

  async function respond(actorId, bookingId, input) {
    const actor = userId(actorId);

    if (
      typeof bookingId !== "string" ||
      !UUID.test(bookingId) ||
      !ownFields(input, ["action"]) ||
      !["accept", "decline", "cancel"].includes(input.action)
    ) {
      throw fault("Invalid booking action.");
    }

    const { rows } = await execute(
      `SELECT public.respond_campus_volunteer_booking(
         $1::uuid, $2::bigint, $3::text
       ) AS status`,
      [bookingId, actor, input.action]
    );

    const expected = {
      accept: "accepted",
      decline: "declined",
      cancel: "cancelled"
    }[input.action];

    if (rows[0]?.status !== expected) {
      throw fault("Unable to confirm the booking action.", 503);
    }

    return { bookingId, status: expected };
  }

  return {
    listSlots,
    createBooking,
    listBookings,
    respond
  };
}

module.exports = {
  createCampusVolunteerBookingService
};

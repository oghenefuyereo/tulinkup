"use strict";

const { validId } = require("./campusDirectoryService");

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validateSchedule(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 3 ||
    !["timeZone", "windows", "expectedRevision"]
      .every(key => Object.hasOwn(input, key))
  ) {
    throw fault("Invalid volunteer schedule.");
  }

  if (
    typeof input.timeZone !== "string" ||
    input.timeZone.length > 100 ||
    !/^[A-Za-z][A-Za-z0-9_+.-]*(\/[A-Za-z0-9_+.-]+)*$/
      .test(input.timeZone)
  ) {
    throw fault("Select a valid time zone.");
  }

  let timeZone;

  try {
    timeZone = new Intl.DateTimeFormat("en-US", {
      timeZone: input.timeZone
    }).resolvedOptions().timeZone;
  } catch {
    throw fault("Select a valid time zone.");
  }

  if (
    !Number.isInteger(input.expectedRevision) ||
    input.expectedRevision < 0 ||
    input.expectedRevision > 2147483646
  ) {
    throw fault("Invalid schedule revision.");
  }

  if (
    !Array.isArray(input.windows) ||
    input.windows.length > 70
  ) {
    throw fault("Invalid availability periods.");
  }

  const windows = input.windows.map(window => {
    if (
      !window ||
      typeof window !== "object" ||
      Array.isArray(window) ||
      Object.keys(window).length !== 3 ||
      !["day", "startMinute", "endMinute"]
        .every(key => Object.hasOwn(window, key))
    ) {
      throw fault("Invalid availability period.");
    }

    const { day, startMinute, endMinute } = window;

    if (
      !Number.isInteger(day) ||
      day < 1 ||
      day > 7 ||
      !Number.isInteger(startMinute) ||
      !Number.isInteger(endMinute) ||
      startMinute < 0 ||
      endMinute > 1440 ||
      endMinute - startMinute < 30 ||
      startMinute % 30 !== 0 ||
      endMinute % 30 !== 0
    ) {
      throw fault("Use valid 30-minute availability periods.");
    }

    return { day, startMinute, endMinute };
  });

  windows.sort((a, b) =>
    a.day - b.day ||
    a.startMinute - b.startMinute
  );

  for (let index = 1; index < windows.length; index++) {
    const previous = windows[index - 1];
    const current = windows[index];

    if (
      previous.day === current.day &&
      current.startMinute < previous.endMinute
    ) {
      throw fault("Availability periods cannot overlap.");
    }
  }

  return {
    timeZone,
    windows,
    expectedRevision: input.expectedRevision
  };
}

function mapSchedule(row) {
  return {
    timeZone: row.time_zone ?? null,
    windows: row.weekly_windows ?? [],
    revision: row.revision === null ||
      row.revision === undefined
      ? 0
      : Number(row.revision),
    updatedAt: row.updated_at ?? null
  };
}

function createCampusVolunteerScheduleService({ database }) {
  async function getSchedule(userId) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const { rows } = await database.query(
      `SELECT
         e.eligible,
         s.time_zone,
         s.weekly_windows,
         s.revision,
         s.updated_at
       FROM (
         SELECT public.is_campus_volunteer_schedule_eligible($1)
           AS eligible
       ) e
       LEFT JOIN public.campus_volunteer_schedules s
         ON s.user_id = $1 AND e.eligible = TRUE`,
      [user]
    );

    if (rows.length !== 1) {
      throw fault("Unable to retrieve schedule.", 503);
    }

    return {
      eligible: rows[0].eligible === true,
      schedule: rows[0].eligible === true
        ? mapSchedule(rows[0])
        : null
    };
  }

  async function saveSchedule(userId, input) {
    const user = validId(userId);

    if (!user) {
      throw fault("Student account required.", 403);
    }

    const data = validateSchedule(input);

    const current = await getSchedule(user);

    if (!current.eligible) {
      throw fault("Volunteer approval is required.", 403);
    }

    if (current.schedule.revision !== data.expectedRevision) {
      throw fault(
        "Your schedule has changed. Refresh before saving.",
        409
      );
    }

    const zone = await database.query(
      `SELECT 1
       FROM pg_catalog.pg_timezone_names
       WHERE name = $1
       LIMIT 1`,
      [data.timeZone]
    );

    if (zone.rows.length !== 1) {
      throw fault("Select a supported time zone.");
    }

    let result;

    if (data.expectedRevision === 0) {
      result = await database.query(
        `INSERT INTO public.campus_volunteer_schedules (
           user_id, time_zone, weekly_windows
         )
         SELECT $1, $2, $3::jsonb
         WHERE public.is_campus_volunteer_schedule_eligible($1)
         ON CONFLICT (user_id) DO NOTHING
         RETURNING
           time_zone, weekly_windows, revision, updated_at`,
        [
          user,
          data.timeZone,
          JSON.stringify(data.windows)
        ]
      );
    } else {
      result = await database.query(
        `UPDATE public.campus_volunteer_schedules
         SET time_zone = $2,
             weekly_windows = $3::jsonb,
             revision = revision + 1,
             updated_at = NOW()
         WHERE user_id = $1
           AND revision = $4
           AND public.is_campus_volunteer_schedule_eligible($1)
         RETURNING
           time_zone, weekly_windows, revision, updated_at`,
        [
          user,
          data.timeZone,
          JSON.stringify(data.windows),
          data.expectedRevision
        ]
      );
    }

    if (result.rows.length !== 1) {
      const latest = await getSchedule(user);

      if (!latest.eligible) {
        throw fault("Volunteer approval is required.", 403);
      }

      throw fault(
        "Your schedule has changed. Refresh before saving.",
        409
      );
    }

    return {
      eligible: true,
      schedule: mapSchedule(result.rows[0])
    };
  }

  return {
    getSchedule,
    saveSchedule
  };
}

module.exports = {
  validateSchedule,
  createCampusVolunteerScheduleService
};

"use strict";

const {
  hasValidPrivatePayment,
  hasValidGroupPricing,
  hasValidGroupPayment,
} = require("../utils/sessionPaymentEligibility");

const {
  getDueReminderRules,
} = require("../utils/sessionReminderTiming");

// Discover eligible private tutoring candidates.
async function discoverPrivateSessions(
  client,
  now = new Date()
) {
  const result = await client.query(
    `
    SELECT
      b.*,
      (
        (b.booking_date + b.booking_time)
        AT TIME ZONE 'America/Toronto'
      ) AS scheduled_at
    FROM public.bookings b
    JOIN public.users student
      ON student.id = b.student_id
    JOIN public.users tutor
      ON tutor.id = b.tutor_id
    WHERE b.status = 'accepted'
      AND student.role = 'student'
      AND student.account_status = 'active'
      AND tutor.role = 'tutor'
      AND tutor.account_status = 'active'
      AND EXISTS (
        SELECT 1
        FROM public.tutor_profiles tp
        WHERE tp.user_id = tutor.id
          AND tp.approval_status = 'approved'
      )
      AND (
        (b.booking_date + b.booking_time)
        AT TIME ZONE 'America/Toronto'
      ) > $1::timestamptz
      AND (
        (b.booking_date + b.booking_time)
        AT TIME ZONE 'America/Toronto'
      ) <= $1::timestamptz + INTERVAL '24 hours'
      AND NOT EXISTS (
        SELECT 1
        FROM public.live_sessions ls
        WHERE ls.session_type = 'one_on_one'
          AND ls.booking_id = b.id
          AND (
            ls.started_at IS NOT NULL
            OR ls.status IN ('live', 'completed', 'cancelled')
          )
      )
    ORDER BY scheduled_at, b.id
    `,
    [now.toISOString()]
  );

  return result.rows
    .filter(hasValidPrivatePayment)
    .flatMap(booking => {
      const rules = getDueReminderRules(
        booking.scheduled_at,
        now
      );

      if (rules.length === 0) {
        return [];
      }

      return [{
        sessionType: "one_on_one",
        sessionId: String(booking.id),
        scheduledAt: new Date(
          booking.scheduled_at
        ).toISOString(),
        subject: booking.subject_name,
        durationMinutes: booking.duration_minutes,
        recipients: [
          {
            userId: String(booking.student_id),
            role: "student",
          },
          {
            userId: String(booking.tutor_id),
            role: "tutor",
          },
        ],
        rules,
      }];
    });
}

// Discover eligible group class candidates.
async function discoverGroupSessions(
  client,
  now = new Date()
) {
  const result = await client.query(
    `
    SELECT g.*
    FROM public.group_classes g
    JOIN public.users tutor
      ON tutor.id = g.tutor_id
    WHERE g.status = 'published'
      AND tutor.role = 'tutor'
      AND tutor.account_status = 'active'
      AND EXISTS (
        SELECT 1
        FROM public.tutor_profiles tp
        WHERE tp.user_id = tutor.id
          AND tp.approval_status = 'approved'
      )
      AND g.scheduled_at > $1::timestamptz
      AND g.scheduled_at <=
        $1::timestamptz + INTERVAL '24 hours'
      AND NOT EXISTS (
        SELECT 1
        FROM public.live_sessions ls
        WHERE ls.session_type = 'group'
          AND ls.group_class_id = g.id
          AND (
            ls.started_at IS NOT NULL
            OR ls.status IN ('live', 'completed', 'cancelled')
          )
      )
    ORDER BY g.scheduled_at, g.id
    `,
    [now.toISOString()]
  );

  const sessions = [];

  for (const classroom of result.rows) {
    if (!hasValidGroupPricing(classroom)) {
      continue;
    }

    const rules = getDueReminderRules(
      classroom.scheduled_at,
      now
    );

    if (rules.length === 0) {
      continue;
    }

    const enrollments = await client.query(
      `
      SELECT e.*
      FROM public.group_class_enrollments e
      JOIN public.users student
        ON student.id = e.student_id
      WHERE e.class_id = $1
        AND e.enrollment_status = 'confirmed'
        AND student.role = 'student'
        AND student.account_status = 'active'
      ORDER BY e.student_id
      `,
      [classroom.id]
    );

    const students = enrollments.rows
      .filter(enrollment =>
        hasValidGroupPayment(
          enrollment,
          classroom
        )
      )
      .map(enrollment => ({
        userId: String(enrollment.student_id),
        role: "student",
      }));

    sessions.push({
      sessionType: "group",
      sessionId: String(classroom.id),
      scheduledAt: new Date(
        classroom.scheduled_at
      ).toISOString(),
      subject: classroom.title,
      durationMinutes: classroom.duration_minutes,
      recipients: [
        {
          userId: String(classroom.tutor_id),
          role: "tutor",
        },
        ...students,
      ],
      rules,
    });
  }

  return sessions;
}

// Discover both supported session types.
async function discoverDueSessions(
  client,
  now = new Date()
) {
  if (
    !(now instanceof Date) ||
    !Number.isFinite(now.getTime())
  ) {
    throw new Error("Invalid discovery time.");
  }

  const privateSessions =
    await discoverPrivateSessions(client, now);

  const groupSessions =
    await discoverGroupSessions(client, now);

  return [
    ...privateSessions,
    ...groupSessions,
  ].sort(
    (a, b) =>
      new Date(a.scheduledAt).getTime() -
      new Date(b.scheduledAt).getTime()
  );
}

module.exports = {
  discoverPrivateSessions,
  discoverGroupSessions,
  discoverDueSessions,
};

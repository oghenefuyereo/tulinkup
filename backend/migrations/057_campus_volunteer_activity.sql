BEGIN;

CREATE FUNCTION public.campus_classroom_verified_seconds(
    p_booking_id UUID
)
RETURNS BIGINT
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $function$

    WITH bounds AS (
        SELECT
            b.booking_id,
            b.student_id,
            b.volunteer_id,

            GREATEST(
                b.starts_at,
                s.started_at
            ) AS credit_start,

            LEAST(
                b.ends_at,
                s.ending_at,
                s.ended_at
            ) AS credit_end

        FROM public.campus_volunteer_bookings b

        JOIN public.campus_volunteer_live_sessions s
          ON s.booking_id = b.booking_id

        WHERE b.booking_id = p_booking_id
          AND b.status = 'completed'
          AND b.price_cents = 0
          AND s.status = 'ended'
    ),

    connections AS (
        SELECT
            e.room_sid,
            e.participant_id,
            e.participant_sid,
            MIN(e.occurred_at) AS joined_at

        FROM public.campus_classroom_attendance_events e

        JOIN bounds b
          ON b.booking_id = e.booking_id

        WHERE e.event_type = 'participant_joined'
          AND e.participant_id IN (
              b.student_id,
              b.volunteer_id
          )

        GROUP BY
            e.room_sid,
            e.participant_id,
            e.participant_sid
    ),

    paired AS (
        SELECT
            c.room_sid,
            c.participant_id,

            GREATEST(
                c.joined_at,
                b.credit_start
            ) AS attended_from,

            LEAST(
                departure.left_at,
                b.credit_end
            ) AS attended_until

        FROM connections c

        CROSS JOIN bounds b

        CROSS JOIN LATERAL (
            SELECT MIN(e.occurred_at) AS left_at

            FROM public.campus_classroom_attendance_events e

            WHERE e.booking_id = b.booking_id
              AND e.room_sid = c.room_sid
              AND e.participant_id = c.participant_id
              AND e.participant_sid = c.participant_sid
              AND e.event_type = 'participant_left'
              AND e.occurred_at >= c.joined_at
        ) departure

        WHERE departure.left_at IS NOT NULL
    ),

    merged AS (
        SELECT
            room_sid,
            participant_id,

            range_agg(
                tstzrange(
                    attended_from,
                    attended_until,
                    '[)'
                )
            ) AS periods

        FROM paired

        WHERE attended_until > attended_from

        GROUP BY room_sid, participant_id
    ),

    shared_attendance AS (
        SELECT volunteer.periods * student.periods AS periods

        FROM merged volunteer

        JOIN merged student
          ON student.room_sid = volunteer.room_sid

        CROSS JOIN bounds b

        WHERE volunteer.participant_id = b.volunteer_id
          AND student.participant_id = b.student_id
    ),

    total_periods AS (
        SELECT range_agg(x.period) AS periods

        FROM shared_attendance s

        CROSS JOIN LATERAL
            unnest(s.periods) AS x(period)
    )

    SELECT COALESCE(
        FLOOR(
            SUM(
                EXTRACT(
                    EPOCH FROM upper(x.period) - lower(x.period)
                )
            )
        ),
        0
    )::BIGINT

    FROM total_periods t

    CROSS JOIN LATERAL
        unnest(t.periods) AS x(period);

$function$;


CREATE FUNCTION public.campus_volunteer_activity(
    p_actor_id BIGINT,
    p_page INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_result JSONB;
BEGIN

    IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Invalid activity page'
            USING ERRCODE = 'CV002';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = p_actor_id
          AND role = 'student'
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Active student account required'
            USING ERRCODE = 'CV001';
    END IF;

    WITH sessions AS MATERIALIZED (
        SELECT
            b.booking_id,
            b.student_id,
            b.topic_name,
            b.course_code,
            i.name AS institution_name,
            b.starts_at,
            b.ends_at,
            b.duration_minutes,

            public.campus_classroom_verified_seconds(
                b.booking_id
            ) AS verified_seconds

        FROM public.campus_volunteer_bookings b

        JOIN public.campus_volunteer_live_sessions s
          ON s.booking_id = b.booking_id

        JOIN public.campus_institutions i
          ON i.id = b.institution_id

        WHERE b.volunteer_id = p_actor_id
          AND b.status = 'completed'
          AND s.status = 'ended'
          AND b.price_cents = 0
    ),

    totals AS (
        SELECT
            COALESCE(SUM(verified_seconds), 0)::BIGINT
                AS verified_seconds,

            COUNT(*) FILTER (
                WHERE verified_seconds > 0
            ) AS verified_sessions,

            COUNT(DISTINCT student_id) FILTER (
                WHERE verified_seconds > 0
            ) AS students_helped

        FROM sessions
    ),

    approved_topics AS (
        SELECT COUNT(*) AS total

        FROM public.campus_volunteer_applications a

        JOIN public.campus_memberships m
          ON m.user_id = a.user_id
         AND m.institution_id = a.institution_id

        JOIN public.campus_institutions i
          ON i.id = a.institution_id

        WHERE a.user_id = p_actor_id
          AND a.status = 'approved'
          AND a.free_of_charge = TRUE
          AND m.status = 'active'
          AND m.affiliation_type = 'student'
          AND i.enabled = TRUE
    ),

    page_rows AS (
        SELECT *
        FROM sessions

        ORDER BY starts_at DESC, booking_id DESC

        LIMIT 21 OFFSET (p_page - 1) * 20
    ),

    visible_rows AS (
        SELECT *
        FROM page_rows

        ORDER BY starts_at DESC, booking_id DESC

        LIMIT 20
    )

    SELECT jsonb_build_object(
        'verifiedSeconds', totals.verified_seconds,
        'verifiedSessions', totals.verified_sessions,
        'studentsHelped', totals.students_helped,
        'approvedTopics', approved_topics.total,
        'page', p_page,
        'hasMore', (SELECT COUNT(*) > 20 FROM page_rows),
        'sessions', COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'bookingId', r.booking_id,
                        'topicName', r.topic_name,
                        'courseCode', r.course_code,
                        'institutionName', r.institution_name,
                        'startsAt', r.starts_at,
                        'endsAt', r.ends_at,
                        'durationMinutes', r.duration_minutes,
                        'verifiedSeconds', r.verified_seconds,
                        'freeOfCharge', TRUE
                    )
                    ORDER BY r.starts_at DESC, r.booking_id DESC
                )
                FROM visible_rows r
            ),
            '[]'::JSONB
        )
    )
    INTO v_result

    FROM totals
    CROSS JOIN approved_topics;

    RETURN v_result;

END;
$function$;


REVOKE ALL ON FUNCTION
    public.campus_classroom_verified_seconds(UUID),
    public.campus_volunteer_activity(BIGINT, INTEGER)
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.campus_volunteer_activity(BIGINT, INTEGER)
TO tulinkup_backend;

COMMIT;

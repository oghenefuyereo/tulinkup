BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION public.list_campus_volunteer_booking_slots(
    p_student_id BIGINT,
    p_application_id UUID,
    p_date DATE,
    p_duration_minutes INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_volunteer_id BIGINT;
    v_volunteer_name TEXT;
    v_institution_name TEXT;
    v_topic_name TEXT;
    v_course_code TEXT;
    v_zone TEXT;
    v_windows JSONB;
    v_today DATE;
    v_date DATE;
    v_slots JSONB := '[]'::JSONB;
BEGIN
    IF p_student_id IS NULL
       OR p_application_id IS NULL
       OR p_duration_minutes IS NULL
       OR p_duration_minutes NOT IN (30, 60)
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV002',
            MESSAGE = 'Invalid availability request.';
    END IF;

    SELECT
        a.user_id,
        volunteer.full_name,
        i.name,
        a.topic_name,
        a.course_code,
        s.time_zone,
        s.weekly_windows
    INTO
        v_volunteer_id,
        v_volunteer_name,
        v_institution_name,
        v_topic_name,
        v_course_code,
        v_zone,
        v_windows
    FROM public.campus_volunteer_applications a
    JOIN public.campus_institutions i
      ON i.id = a.institution_id
    JOIN public.users volunteer
      ON volunteer.id = a.user_id
    JOIN public.users learner
      ON learner.id = p_student_id
    JOIN public.campus_memberships vm
      ON vm.user_id = a.user_id
     AND vm.institution_id = a.institution_id
    JOIN public.campus_memberships sm
      ON sm.user_id = p_student_id
     AND sm.institution_id = a.institution_id
    LEFT JOIN public.campus_volunteer_schedules s
      ON s.user_id = a.user_id
    WHERE a.application_id = p_application_id
      AND a.status = 'approved'
      AND a.free_of_charge = TRUE
      AND a.user_id <> p_student_id
      AND volunteer.role = 'student'
      AND volunteer.account_status = 'active'
      AND learner.role = 'student'
      AND learner.account_status = 'active'
      AND vm.status = 'active'
      AND vm.affiliation_type = 'student'
      AND vm.verified_at IS NOT NULL
      AND sm.status = 'active'
      AND sm.affiliation_type = 'student'
      AND sm.verified_at IS NOT NULL
      AND i.enabled = TRUE;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Volunteer availability is not accessible.';
    END IF;

    v_today := (
        statement_timestamp()
        AT TIME ZONE COALESCE(v_zone, 'UTC')
    )::DATE;

    v_date := COALESCE(p_date, v_today);

    IF NOT isfinite(v_date)
       OR v_date < v_today
       OR v_date > v_today + 30
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV002',
            MESSAGE = 'Select a date within the next 30 days.';
    END IF;

    IF v_zone IS NOT NULL AND v_windows IS NOT NULL THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'startsAt', available.starts_at
                )
                ORDER BY available.starts_at
            ),
            '[]'::JSONB
        )
        INTO v_slots
        FROM (
            SELECT DISTINCT converted.starts_at
            FROM (
                SELECT
                    local_times.local_start,
                    local_times.local_start
                        AT TIME ZONE v_zone AS starts_at
                FROM (
                    SELECT
                        v_date::TIMESTAMP
                        + make_interval(mins => t.start_minute)
                        AS local_start
                    FROM jsonb_array_elements(v_windows) AS w(value)
                    CROSS JOIN LATERAL generate_series(
                        (w.value->>'startMinute')::INTEGER,
                        (w.value->>'endMinute')::INTEGER
                            - p_duration_minutes,
                        30
                    ) AS t(start_minute)
                    WHERE (w.value->>'day')::INTEGER =
                        EXTRACT(ISODOW FROM v_date)::INTEGER
                ) local_times
            ) converted
            WHERE converted.starts_at > statement_timestamp()
              AND converted.starts_at <=
                  statement_timestamp() + INTERVAL '30 days'
              AND (
                  converted.starts_at AT TIME ZONE v_zone
              ) = converted.local_start
              AND (
                  (
                      converted.starts_at
                      + make_interval(mins => p_duration_minutes)
                  ) AT TIME ZONE v_zone
              ) = (
                  converted.local_start
                  + make_interval(mins => p_duration_minutes)
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.campus_volunteer_bookings b
                  WHERE b.status IN ('pending', 'accepted')
                    AND (
                        b.student_id IN (
                            p_student_id, v_volunteer_id
                        )
                        OR b.volunteer_id IN (
                            p_student_id, v_volunteer_id
                        )
                    )
                    AND b.starts_at <
                        converted.starts_at
                        + make_interval(mins => p_duration_minutes)
                    AND b.ends_at > converted.starts_at
              )
        ) available;
    END IF;

    RETURN jsonb_build_object(
        'applicationId', p_application_id,
        'volunteerName', v_volunteer_name,
        'institutionName', v_institution_name,
        'topicName', v_topic_name,
        'courseCode', v_course_code,
        'timeZone', v_zone,
        'date', v_date::TEXT,
        'durationMinutes', p_duration_minutes,
        'freeOfCharge', TRUE,
        'slots', v_slots
    );
END;
$function$;

REVOKE ALL
ON FUNCTION public.list_campus_volunteer_booking_slots(
    BIGINT, UUID, DATE, INTEGER
)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.list_campus_volunteer_booking_slots(
    BIGINT, UUID, DATE, INTEGER
)
TO tulinkup_backend;

COMMIT;

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION public.create_campus_volunteer_booking(
    p_booking_id UUID,
    p_student_id BIGINT,
    p_application_id UUID,
    p_starts_at TIMESTAMPTZ,
    p_duration_minutes INTEGER
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_volunteer_id BIGINT;
    v_institution_id BIGINT;
    v_topic_name TEXT;
    v_course_code TEXT;
    v_time_zone TEXT;
    v_windows JSONB;
    v_ends_at TIMESTAMPTZ;
    v_local_start TIMESTAMP;
    v_local_end TIMESTAMP;
    v_start_minute INTEGER;
    v_matches INTEGER;
BEGIN
    IF p_booking_id IS NULL
       OR p_student_id IS NULL
       OR p_application_id IS NULL
       OR p_starts_at IS NULL
       OR NOT isfinite(p_starts_at)
       OR p_duration_minutes IS NULL
       OR p_duration_minutes NOT IN (30, 60)
       OR p_starts_at <= statement_timestamp()
       OR p_starts_at >
          statement_timestamp() + INTERVAL '30 days'
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV002',
            MESSAGE = 'Invalid volunteer booking time.';
    END IF;

    SELECT a.user_id
    INTO v_volunteer_id
    FROM public.campus_volunteer_applications a
    WHERE a.application_id = p_application_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Volunteer unavailable.';
    END IF;

    IF p_student_id = v_volunteer_id THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV002',
            MESSAGE = 'You cannot book yourself.';
    END IF;

    PERFORM u.id
    FROM public.users u
    WHERE u.id IN (p_student_id, v_volunteer_id)
      AND u.role = 'student'
      AND u.account_status = 'active'
    ORDER BY u.id
    FOR UPDATE;

    GET DIAGNOSTICS v_matches = ROW_COUNT;

    IF v_matches <> 2 THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Participant unavailable.';
    END IF;

    SELECT a.institution_id, a.topic_name, a.course_code
    INTO v_institution_id, v_topic_name, v_course_code
    FROM public.campus_volunteer_applications a
    WHERE a.application_id = p_application_id
      AND a.user_id = v_volunteer_id
      AND a.status = 'approved'
      AND a.free_of_charge = TRUE
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Volunteer unavailable.';
    END IF;

    PERFORM m.user_id
    FROM public.campus_memberships m
    JOIN public.campus_institutions i
      ON i.id = m.institution_id
    WHERE m.user_id IN (p_student_id, v_volunteer_id)
      AND m.institution_id = v_institution_id
      AND m.status = 'active'
      AND m.verified_at IS NOT NULL
      AND m.affiliation_type = 'student'
      AND i.enabled = TRUE
    ORDER BY m.user_id
    FOR SHARE OF m, i;

    GET DIAGNOSTICS v_matches = ROW_COUNT;

    IF v_matches <> 2 THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Verified campus membership required.';
    END IF;

    SELECT s.time_zone, s.weekly_windows
    INTO v_time_zone, v_windows
    FROM public.campus_volunteer_schedules s
    WHERE s.user_id = v_volunteer_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV003',
            MESSAGE = 'Volunteer availability is unavailable.';
    END IF;

    v_ends_at := p_starts_at +
        make_interval(mins => p_duration_minutes);

    v_local_start := p_starts_at AT TIME ZONE v_time_zone;
    v_local_end := v_ends_at AT TIME ZONE v_time_zone;

    v_start_minute :=
        EXTRACT(HOUR FROM v_local_start)::INTEGER * 60
        + EXTRACT(MINUTE FROM v_local_start)::INTEGER;

    IF date_trunc('minute', v_local_start) <> v_local_start
       OR v_start_minute % 30 <> 0
       OR v_local_end <> v_local_start +
            make_interval(mins => p_duration_minutes)
       OR NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements(v_windows) AS w(value)
           WHERE (w.value->>'day')::INTEGER =
               EXTRACT(ISODOW FROM v_local_start)::INTEGER
             AND (w.value->>'startMinute')::INTEGER <=
                 v_start_minute
             AND (w.value->>'endMinute')::INTEGER >=
                 v_start_minute + p_duration_minutes
       )
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV003',
            MESSAGE = 'Selected time is outside volunteer availability.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.campus_volunteer_bookings
        WHERE student_id = p_student_id
          AND status = 'pending'
          AND starts_at > statement_timestamp()
    ) >= 5
    OR (
        SELECT COUNT(*)
        FROM public.campus_volunteer_bookings
        WHERE student_id = p_student_id
          AND requested_at >=
              statement_timestamp() - INTERVAL '24 hours'
    ) >= 10
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV004',
            MESSAGE = 'Volunteer booking request limit reached.';
    END IF;

    INSERT INTO public.campus_volunteer_bookings (
        booking_id,
        student_id,
        volunteer_id,
        institution_id,
        application_id,
        topic_name,
        course_code,
        starts_at,
        ends_at,
        duration_minutes
    ) VALUES (
        p_booking_id,
        p_student_id,
        v_volunteer_id,
        v_institution_id,
        p_application_id,
        v_topic_name,
        v_course_code,
        p_starts_at,
        v_ends_at,
        p_duration_minutes
    );

    RETURN p_booking_id;
END;
$function$;

CREATE FUNCTION public.respond_campus_volunteer_booking(
    p_booking_id UUID,
    p_actor_id BIGINT,
    p_action TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    b public.campus_volunteer_bookings%ROWTYPE;
    v_matches INTEGER;
BEGIN
    IF p_booking_id IS NULL
       OR p_actor_id IS NULL
       OR p_action IS NULL
       OR p_action NOT IN ('accept', 'decline', 'cancel')
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV002',
            MESSAGE = 'Invalid booking action.';
    END IF;

    SELECT *
    INTO b
    FROM public.campus_volunteer_bookings
    WHERE booking_id = p_booking_id
      AND p_actor_id IN (student_id, volunteer_id);

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV005',
            MESSAGE = 'Booking not found.';
    END IF;

    PERFORM u.id
    FROM public.users u
    WHERE u.id IN (b.student_id, b.volunteer_id)
    ORDER BY u.id
    FOR UPDATE;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = p_actor_id
          AND role = 'student'
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV001',
            MESSAGE = 'Student account required.';
    END IF;

    SELECT *
    INTO b
    FROM public.campus_volunteer_bookings
    WHERE booking_id = p_booking_id
      AND p_actor_id IN (student_id, volunteer_id)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'CV005',
            MESSAGE = 'Booking not found.';
    END IF;

    IF p_action IN ('accept', 'decline') THEN
        IF p_actor_id <> b.volunteer_id THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV001',
                MESSAGE = 'Only the volunteer can respond.';
        END IF;

        IF b.status <> 'pending' THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV003',
                MESSAGE = 'Booking status has changed.';
        END IF;
    END IF;

    IF p_action = 'accept' THEN
        IF b.starts_at <= statement_timestamp() THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV003',
                MESSAGE = 'This booking has already started.';
        END IF;

        IF (
            SELECT COUNT(*)
            FROM public.users
            WHERE id IN (b.student_id, b.volunteer_id)
              AND role = 'student'
              AND account_status = 'active'
        ) <> 2 THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV001',
                MESSAGE = 'Participant unavailable.';
        END IF;

        PERFORM a.application_id
        FROM public.campus_volunteer_applications a
        WHERE a.application_id = b.application_id
          AND a.user_id = b.volunteer_id
          AND a.institution_id = b.institution_id
          AND a.status = 'approved'
          AND a.free_of_charge = TRUE
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV001',
                MESSAGE = 'Volunteer approval required.';
        END IF;

        PERFORM m.user_id
        FROM public.campus_memberships m
        JOIN public.campus_institutions i
          ON i.id = m.institution_id
        WHERE m.user_id IN (b.student_id, b.volunteer_id)
          AND m.institution_id = b.institution_id
          AND m.status = 'active'
          AND m.verified_at IS NOT NULL
          AND m.affiliation_type = 'student'
          AND i.enabled = TRUE
        ORDER BY m.user_id
        FOR SHARE OF m, i;

        GET DIAGNOSTICS v_matches = ROW_COUNT;

        IF v_matches <> 2 THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV001',
                MESSAGE = 'Verified campus membership required.';
        END IF;

        UPDATE public.campus_volunteer_bookings
        SET status = 'accepted',
            responded_at = NOW(),
            updated_at = NOW()
        WHERE booking_id = p_booking_id;

        RETURN 'accepted';

    ELSIF p_action = 'decline' THEN
        UPDATE public.campus_volunteer_bookings
        SET status = 'declined',
            responded_at = NOW(),
            updated_at = NOW()
        WHERE booking_id = p_booking_id;

        RETURN 'declined';

    ELSE
        IF b.status NOT IN ('pending', 'accepted')
           OR (
               b.status = 'accepted'
               AND b.starts_at <= statement_timestamp()
           )
        THEN
            RAISE EXCEPTION USING
                ERRCODE = 'CV003',
                MESSAGE = 'This booking cannot be cancelled.';
        END IF;

        UPDATE public.campus_volunteer_bookings
        SET status = 'cancelled',
            cancelled_at = NOW(),
            cancelled_by = p_actor_id,
            updated_at = NOW()
        WHERE booking_id = p_booking_id;

        RETURN 'cancelled';
    END IF;
END;
$function$;

REVOKE ALL
ON FUNCTION public.create_campus_volunteer_booking(
    UUID, BIGINT, UUID, TIMESTAMPTZ, INTEGER
)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

REVOKE ALL
ON FUNCTION public.respond_campus_volunteer_booking(
    UUID, BIGINT, TEXT
)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.create_campus_volunteer_booking(
    UUID, BIGINT, UUID, TIMESTAMPTZ, INTEGER
)
TO tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.respond_campus_volunteer_booking(
    UUID, BIGINT, TEXT
)
TO tulinkup_backend;

COMMIT;

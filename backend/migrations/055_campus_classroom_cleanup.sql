BEGIN;

CREATE INDEX campus_classroom_open_sessions
ON public.campus_volunteer_live_sessions (
    started_at, booking_id
)
WHERE status IN ('live', 'ending');

CREATE FUNCTION public.campus_classroom_can_continue(
    p_booking_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
SET search_path = pg_catalog
AS $function$

    SELECT EXISTS (
        SELECT 1
        FROM public.campus_volunteer_bookings b

        JOIN public.campus_institutions i
          ON i.id = b.institution_id

        JOIN public.campus_volunteer_applications a
          ON a.application_id = b.application_id
         AND a.user_id = b.volunteer_id
         AND a.institution_id = b.institution_id

        WHERE b.booking_id = p_booking_id
          AND b.status = 'accepted'
          AND b.price_cents = 0
          AND clock_timestamp() >= b.starts_at
          AND clock_timestamp() < b.ends_at
          AND i.enabled = TRUE
          AND a.status = 'approved'
          AND a.free_of_charge = TRUE
          AND (
              SELECT COUNT(*)
              FROM public.campus_memberships m
              JOIN public.users u ON u.id = m.user_id
              WHERE m.institution_id = b.institution_id
                AND m.user_id IN (
                    b.student_id, b.volunteer_id
                )
                AND m.status = 'active'
                AND m.affiliation_type = 'student'
                AND m.verified_at IS NOT NULL
                AND u.role = 'student'
                AND u.account_status = 'active'
          ) = 2
    );

$function$;

CREATE FUNCTION public.campus_classroom_cleanup_candidates(
    p_close_all BOOLEAN
)
RETURNS TABLE (booking_id UUID)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$

    SELECT s.booking_id
    FROM public.campus_volunteer_live_sessions s
    WHERE s.status = 'ending'
       OR (
           s.status = 'live'
           AND (
               p_close_all IS TRUE
               OR NOT public.campus_classroom_can_continue(
                   s.booking_id
               )
           )
       )
    ORDER BY s.started_at, s.booking_id
    LIMIT 50;

$function$;

CREATE FUNCTION public.campus_classroom_reconcile(
    p_booking_id UUID,
    p_action TEXT,
    p_close_all BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_booking public.campus_volunteer_bookings%ROWTYPE;
    v_session public.campus_volunteer_live_sessions%ROWTYPE;
    v_room TEXT;
    v_now TIMESTAMPTZ;
    v_close BOOLEAN := TRUE;
BEGIN
    IF p_booking_id IS NULL
        OR p_action IS NULL
        OR p_action NOT IN ('prepare', 'finish')
        OR p_close_all IS NULL
    THEN
        RAISE EXCEPTION 'Invalid cleanup action'
            USING ERRCODE = 'CV002';
    END IF;

    v_room := 'campus-volunteer-' || p_booking_id::TEXT;

    SELECT *
    INTO v_booking
    FROM public.campus_volunteer_bookings
    WHERE booking_id = p_booking_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'roomName', v_room,
            'shouldClose', TRUE,
            'participantIds', jsonb_build_array(),
            'classroomStatus', 'missing'
        );
    END IF;

    SELECT *
    INTO v_session
    FROM public.campus_volunteer_live_sessions
    WHERE booking_id = p_booking_id;

    v_now := clock_timestamp();

    IF p_action = 'prepare' THEN

        IF v_session.status = 'live' THEN

            IF NOT p_close_all
                AND public.campus_classroom_can_continue(
                    p_booking_id
                )
            THEN
                v_close := FALSE;

            ELSE
                UPDATE public.campus_volunteer_live_sessions
                SET status = 'ending',
                    ending_at = v_now
                WHERE booking_id = p_booking_id
                RETURNING * INTO v_session;
            END IF;

        END IF;

    ELSIF p_action = 'finish' THEN

        IF v_session.status = 'ending' THEN

            UPDATE public.campus_volunteer_live_sessions
            SET status = 'ended',
                ended_at = v_now
            WHERE booking_id = p_booking_id
            RETURNING * INTO v_session;

            UPDATE public.campus_volunteer_bookings
            SET status = 'completed',
                updated_at = v_now
            WHERE booking_id = p_booking_id
              AND status = 'accepted';

        ELSIF v_session.status = 'live' THEN
            RAISE EXCEPTION 'Classroom closure not prepared'
                USING ERRCODE = 'CV003';
        END IF;

    END IF;

    RETURN jsonb_build_object(
        'roomName', v_room,
        'shouldClose', v_close,
        'classroomStatus',
            COALESCE(v_session.status, 'missing'),
        'participantIds', jsonb_build_array(
            v_booking.student_id::TEXT,
            v_booking.volunteer_id::TEXT
        )
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.campus_classroom_can_continue(UUID),
    public.campus_classroom_cleanup_candidates(BOOLEAN),
    public.campus_classroom_reconcile(UUID, TEXT, BOOLEAN)
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.campus_classroom_cleanup_candidates(BOOLEAN),
    public.campus_classroom_reconcile(UUID, TEXT, BOOLEAN)
TO tulinkup_backend;

COMMIT;

BEGIN;

CREATE TABLE public.campus_volunteer_live_sessions (
    booking_id UUID PRIMARY KEY
        REFERENCES public.campus_volunteer_bookings(booking_id),

    status VARCHAR(20) NOT NULL DEFAULT 'live'
        CHECK (status IN ('live', 'ending', 'ended')),

    started_at TIMESTAMPTZ NOT NULL,

    ending_at TIMESTAMPTZ,

    ended_at TIMESTAMPTZ,

    CHECK (
        (status = 'live'
            AND ending_at IS NULL
            AND ended_at IS NULL)
        OR
        (status = 'ending'
            AND ending_at IS NOT NULL
            AND ended_at IS NULL)
        OR
        (status = 'ended'
            AND ending_at IS NOT NULL
            AND ended_at IS NOT NULL)
    ),

    CHECK (
        ending_at IS NULL OR ending_at >= started_at
    ),

    CHECK (
        ended_at IS NULL OR ended_at >= ending_at
    )
);

ALTER TABLE public.campus_volunteer_live_sessions
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.campus_volunteer_live_sessions
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

CREATE FUNCTION public.campus_volunteer_classroom_action(
    p_booking_id UUID,
    p_actor_id BIGINT,
    p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_booking public.campus_volunteer_bookings%ROWTYPE;
    v_session public.campus_volunteer_live_sessions%ROWTYPE;
    v_name TEXT;
    v_volunteer BOOLEAN;
    v_eligible BOOLEAN;
    v_window BOOLEAN;
    v_now TIMESTAMPTZ;
BEGIN
    IF p_action IS NULL OR p_action NOT IN (
        'status', 'start', 'join',
        'begin_end', 'finish_end'
    ) THEN
        RAISE EXCEPTION 'Invalid classroom action'
            USING ERRCODE = 'CV002';
    END IF;

    SELECT full_name
    INTO v_name
    FROM public.users
    WHERE id = p_actor_id
      AND role = 'student'
      AND account_status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active student account required'
            USING ERRCODE = 'CV001';
    END IF;

    SELECT *
    INTO v_booking
    FROM public.campus_volunteer_bookings
    WHERE booking_id = p_booking_id
      AND p_actor_id IN (student_id, volunteer_id)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Campus booking not found'
            USING ERRCODE = 'CV005';
    END IF;

    SELECT *
    INTO v_session
    FROM public.campus_volunteer_live_sessions
    WHERE booking_id = p_booking_id;

    v_now := clock_timestamp();

    v_volunteer := (
        p_actor_id = v_booking.volunteer_id
    );

    v_window := (
        v_now >= v_booking.starts_at
        AND v_now < v_booking.ends_at
    );

    SELECT
        EXISTS (
            SELECT 1
            FROM public.campus_institutions i
            WHERE i.id = v_booking.institution_id
              AND i.enabled = TRUE
        )
        AND EXISTS (
            SELECT 1
            FROM public.campus_volunteer_applications a
            WHERE a.application_id = v_booking.application_id
              AND a.user_id = v_booking.volunteer_id
              AND a.institution_id = v_booking.institution_id
              AND a.status = 'approved'
              AND a.free_of_charge = TRUE
        )
        AND (
            SELECT COUNT(*) = 2
            FROM public.campus_memberships m
            JOIN public.users u ON u.id = m.user_id
            WHERE m.institution_id = v_booking.institution_id
              AND m.user_id IN (
                  v_booking.student_id,
                  v_booking.volunteer_id
              )
              AND m.status = 'active'
              AND m.affiliation_type = 'student'
              AND m.verified_at IS NOT NULL
              AND u.role = 'student'
              AND u.account_status = 'active'
        )
    INTO v_eligible;

    IF p_action IN ('start', 'join') THEN

        IF NOT v_eligible
            OR v_booking.price_cents <> 0 THEN
            RAISE EXCEPTION 'Campus tutoring unavailable'
                USING ERRCODE = 'CV001';
        END IF;

        IF v_booking.status <> 'accepted'
            OR NOT v_window THEN
            RAISE EXCEPTION 'Classroom is not available'
                USING ERRCODE = 'CV003';
        END IF;

    END IF;

    IF p_action = 'start' THEN

        IF NOT v_volunteer THEN
            RAISE EXCEPTION 'Only the volunteer can start'
                USING ERRCODE = 'CV001';
        END IF;

        IF v_session.booking_id IS NULL THEN
            INSERT INTO public.campus_volunteer_live_sessions (
                booking_id,
                started_at
            )
            VALUES (
                p_booking_id,
                v_now
            )
            RETURNING * INTO v_session;

        ELSIF v_session.status <> 'live' THEN
            RAISE EXCEPTION 'Classroom cannot be restarted'
                USING ERRCODE = 'CV003';
        END IF;

    ELSIF p_action = 'join' THEN

        IF v_session.booking_id IS NULL
            OR v_session.status <> 'live' THEN
            RAISE EXCEPTION 'Volunteer has not started the classroom'
                USING ERRCODE = 'CV003';
        END IF;

    ELSIF p_action IN ('begin_end', 'finish_end') THEN

        IF NOT v_volunteer THEN
            RAISE EXCEPTION 'Only the volunteer can end'
                USING ERRCODE = 'CV001';
        END IF;

        IF v_session.booking_id IS NULL THEN
            RAISE EXCEPTION 'Classroom has not started'
                USING ERRCODE = 'CV003';
        END IF;

        IF p_action = 'begin_end'
            AND v_session.status = 'live' THEN

            UPDATE public.campus_volunteer_live_sessions
            SET status = 'ending',
                ending_at = v_now
            WHERE booking_id = p_booking_id
            RETURNING * INTO v_session;

        ELSIF p_action = 'finish_end'
            AND v_session.status = 'ending' THEN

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

            v_booking.status := 'completed';

        ELSIF p_action = 'finish_end'
            AND v_session.status <> 'ended' THEN

            RAISE EXCEPTION 'Classroom closure not initiated'
                USING ERRCODE = 'CV003';

        END IF;

    END IF;

    RETURN jsonb_build_object(
        'bookingId', p_booking_id,
        'bookingStatus', v_booking.status,
        'classroomStatus',
            COALESCE(v_session.status, 'scheduled'),
        'roomName', 'campus-volunteer-' || p_booking_id::TEXT,
        'participantRole',
            CASE WHEN v_volunteer
                THEN 'volunteer'
                ELSE 'student'
            END,
        'participantName', v_name,
        'topicName', v_booking.topic_name,
        'startsAt', v_booking.starts_at,
        'endsAt', v_booking.ends_at,
        'startedAt', v_session.started_at,
        'endedAt', v_session.ended_at,
        'freeOfCharge', TRUE,
        'canStart',
            v_volunteer
            AND v_eligible
            AND v_window
            AND v_booking.status = 'accepted'
            AND v_session.booking_id IS NULL,
        'canJoin',
            v_eligible
            AND v_window
            AND v_booking.status = 'accepted'
            AND COALESCE(v_session.status = 'live', FALSE),
        'canEnd',
            v_volunteer
            AND COALESCE(
                v_session.status IN ('live', 'ending'),
                FALSE
            )
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.campus_volunteer_classroom_action(UUID, BIGINT, TEXT)
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.campus_volunteer_classroom_action(UUID, BIGINT, TEXT)
TO tulinkup_backend;

COMMIT;

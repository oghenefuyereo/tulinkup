BEGIN;

CREATE TABLE public.campus_classroom_attendance_events (
    event_id UUID PRIMARY KEY,

    booking_id UUID NOT NULL
        REFERENCES public.campus_volunteer_live_sessions(booking_id),

    participant_id BIGINT NOT NULL
        CHECK (participant_id > 0),

    room_sid VARCHAR(128) NOT NULL
        CHECK (room_sid ~ '^[A-Za-z0-9_-]+$'),

    participant_sid VARCHAR(128) NOT NULL
        CHECK (participant_sid ~ '^[A-Za-z0-9_-]+$'),

    event_type VARCHAR(30) NOT NULL
        CHECK (
            event_type IN (
                'participant_joined',
                'participant_left'
            )
        ),

    occurred_at TIMESTAMPTZ NOT NULL,

    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX campus_classroom_attendance_lookup
ON public.campus_classroom_attendance_events (
    booking_id,
    room_sid,
    participant_id,
    participant_sid,
    occurred_at
);

CREATE UNIQUE INDEX campus_classroom_attendance_unique_event
ON public.campus_classroom_attendance_events (
    booking_id,
    room_sid,
    participant_id,
    participant_sid,
    event_type,
    occurred_at
);

ALTER TABLE public.campus_classroom_attendance_events
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.campus_classroom_attendance_events
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

CREATE FUNCTION public.record_campus_classroom_attendance(
    p_booking_id UUID,
    p_event_id UUID,
    p_participant_id BIGINT,
    p_room_sid TEXT,
    p_participant_sid TEXT,
    p_event_type TEXT,
    p_occurred_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    v_booking public.campus_volunteer_bookings%ROWTYPE;
    v_session public.campus_volunteer_live_sessions%ROWTYPE;
    v_count INTEGER;
BEGIN

    -- Reject invalid event information.
    IF p_booking_id IS NULL
        OR p_event_id IS NULL
        OR p_participant_id IS NULL
        OR p_participant_id <= 0
        OR p_room_sid IS NULL
        OR p_participant_sid IS NULL
        OR char_length(p_room_sid) NOT BETWEEN 1 AND 128
        OR char_length(p_participant_sid) NOT BETWEEN 1 AND 128
        OR p_room_sid !~ '^[A-Za-z0-9_-]+$'
        OR p_participant_sid !~ '^[A-Za-z0-9_-]+$'
        OR p_event_type IS NULL
        OR p_event_type NOT IN (
            'participant_joined',
            'participant_left'
        )
        OR p_occurred_at IS NULL
        OR NOT isfinite(p_occurred_at)
        OR p_occurred_at >
            clock_timestamp() + INTERVAL '30 seconds'
    THEN
        RETURN FALSE;
    END IF;

    -- Serialize attendance with the booking lifecycle.
    SELECT *
    INTO v_booking
    FROM public.campus_volunteer_bookings
    WHERE booking_id = p_booking_id
    FOR UPDATE;

    IF NOT FOUND
        OR p_participant_id NOT IN (
            v_booking.student_id,
            v_booking.volunteer_id
        )
        OR v_booking.price_cents <> 0
    THEN
        RETURN FALSE;
    END IF;

    SELECT *
    INTO v_session
    FROM public.campus_volunteer_live_sessions
    WHERE booking_id = p_booking_id;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    -- Webhook timestamps are rounded to seconds.
    IF p_occurred_at <
        date_trunc('second', v_session.started_at)
    THEN
        RETURN FALSE;
    END IF;

    IF p_event_type = 'participant_joined' THEN

        -- Only presently authorized live joins are credited.
        IF v_session.status <> 'live'
            OR NOT public.campus_classroom_can_continue(
                p_booking_id
            )
            OR p_occurred_at >= v_booking.ends_at
        THEN
            RETURN FALSE;
        END IF;

    ELSE

        -- Permit legitimate departure events during closure.
        -- Credited duration will still be capped by the booking
        -- window and actual classroom closure time.
        IF p_occurred_at >
            GREATEST(
                v_booking.ends_at,
                COALESCE(
                    v_session.ended_at,
                    v_booking.ends_at
                )
            ) + INTERVAL '2 minutes'
        THEN
            RETURN FALSE;
        END IF;

    END IF;

    INSERT INTO public.campus_classroom_attendance_events (
        event_id,
        booking_id,
        participant_id,
        room_sid,
        participant_sid,
        event_type,
        occurred_at
    )
    VALUES (
        p_event_id,
        p_booking_id,
        p_participant_id,
        p_room_sid,
        p_participant_sid,
        p_event_type,
        p_occurred_at
    )
    ON CONFLICT DO NOTHING;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN v_count = 1;

END;
$function$;

REVOKE ALL ON FUNCTION
    public.record_campus_classroom_attendance(
        UUID, UUID, BIGINT, TEXT, TEXT, TEXT, TIMESTAMPTZ
    )
FROM PUBLIC, anon, authenticated,
    service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.record_campus_classroom_attendance(
        UUID, UUID, BIGINT, TEXT, TEXT, TEXT, TIMESTAMPTZ
    )
TO tulinkup_backend;

COMMIT;

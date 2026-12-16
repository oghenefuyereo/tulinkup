BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.meeting_public_record(
    p_meeting_id UUID,
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT jsonb_build_object(
        'meetingId', m.meeting_id,
        'hostId', m.host_id::TEXT,
        'hostName', COALESCE(NULLIF(btrim(CASE WHEN u.role='tutor' THEN tp.display_name ELSE sp.display_name END), ''), u.full_name),
        'participantStatus', CASE WHEN m.host_id=p_actor_id THEN 'host' ELSE p.participant_status END,
        'title', m.title,
        'description', m.description,
        'meetingType', m.meeting_type,
        'meetingMode', m.meeting_mode,
        'status', m.status,
        'startsAt', m.starts_at,
        'endsAt', m.ends_at,
        'maxParticipants', m.max_participants,
        'isHost', m.host_id = p_actor_id,
        'startedAt', m.started_at,
        'endedAt', m.ended_at,
        'cancelledAt', m.cancelled_at,
        'createdAt', m.created_at,
        'updatedAt', m.updated_at
    )
    FROM public.meeting_meetings m
    JOIN public.users u ON u.id=m.host_id
    LEFT JOIN public.student_profiles sp ON sp.user_id=m.host_id
    LEFT JOIN public.tutor_profiles tp ON tp.user_id=m.host_id
    LEFT JOIN public.meeting_participants p ON p.meeting_id=m.meeting_id AND p.user_id=p_actor_id
    WHERE m.meeting_id = p_meeting_id
      AND public.meeting_can_access(
          p_actor_id, p_meeting_id
      );
$function$;

CREATE FUNCTION public.meeting_list_reschedule_slots(
    p_actor BIGINT, p_meeting UUID, p_date DATE, p_duration INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_context RECORD; v_today DATE; v_slots JSONB;
        v_meeting public.meeting_meetings%ROWTYPE; v_booker BIGINT; v_slug TEXT;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_validate_appointment_duration(p_duration);
    PERFORM public.meeting_check_rate(p_actor, 'read');
    SELECT * INTO v_meeting FROM public.meeting_meetings
    WHERE meeting_id = p_meeting AND meeting_type = 'appointment';
    IF NOT FOUND THEN RAISE EXCEPTION 'Appointment not found.' USING ERRCODE = 'P0404'; END IF;
    SELECT user_id INTO v_booker FROM public.meeting_participants
    WHERE meeting_id = p_meeting AND participant_status = 'accepted';
    IF v_booker IS NULL OR p_actor NOT IN (v_meeting.host_id, v_booker)
       OR NOT public.meeting_is_eligible_user(v_booker)
       OR NOT public.meeting_is_eligible_user(v_meeting.host_id)
       OR public.meeting_users_are_blocked(v_meeting.host_id, v_booker)
    THEN RAISE EXCEPTION 'Appointment not found.' USING ERRCODE = 'P0404'; END IF;
    IF v_meeting.status <> 'scheduled' OR v_meeting.starts_at <= clock_timestamp()
    THEN RAISE EXCEPTION 'Appointment cannot be rescheduled.' USING ERRCODE = 'P0409'; END IF;
    PERFORM public.meeting_require_actor(v_booker);
    PERFORM public.meeting_require_actor(v_meeting.host_id);
    SELECT slug INTO v_slug FROM public.meeting_booking_links WHERE user_id = v_meeting.host_id;
    SELECT * INTO v_context FROM public.meeting_booking_context(v_booker, v_slug);
    IF v_context.host_id <> v_meeting.host_id THEN
        RAISE EXCEPTION 'Booking link has changed.' USING ERRCODE = 'P0409';
    END IF;
    v_today := (clock_timestamp() AT TIME ZONE v_context.time_zone)::DATE;
    p_date := COALESCE(p_date,v_today);
    IF NOT isfinite(p_date) OR p_date < v_today OR p_date > v_today + 365 THEN
        RAISE EXCEPTION 'Invalid appointment date.' USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'startsAt', candidate, 'endsAt', candidate + make_interval(mins => p_duration)
    ) ORDER BY candidate), '[]'::JSONB)
    INTO v_slots
    FROM (
        SELECT DISTINCT g.local_start AT TIME ZONE v_context.time_zone AS candidate
        FROM public.meeting_availability a
        CROSS JOIN LATERAL generate_series(
            p_date + a.start_time,
            p_date + a.end_time - make_interval(mins => p_duration),
            INTERVAL '15 minutes'
        ) AS g(local_start)
        WHERE a.user_id = v_context.host_id AND a.is_enabled
          AND a.day_of_week = extract(isodow FROM p_date)::INTEGER
          AND ((g.local_start AT TIME ZONE v_context.time_zone) AT TIME ZONE v_context.time_zone)
              = g.local_start
    ) candidates
    WHERE public.meeting_slot_is_available(
        v_context.host_id, v_context.time_zone, candidate, p_duration, v_booker, p_meeting
    );
    RETURN jsonb_build_object(
        'hostId', v_context.host_id::TEXT, 'timeZone', v_context.time_zone,
        'date', p_date, 'durationMinutes', p_duration, 'freeOfCharge', TRUE,
        'slots', v_slots
    );
END;
$function$;

CREATE FUNCTION public.meeting_get_host_booking_page(p_actor BIGINT, p_host BIGINT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_slug TEXT; v_page JSONB;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    SELECT slug INTO v_slug FROM public.meeting_booking_links WHERE user_id=p_host;
    IF NOT FOUND THEN
        PERFORM public.meeting_check_rate(p_actor, 'read');
        RAISE EXCEPTION 'Booking link not found.' USING ERRCODE='P0404';
    END IF;
    v_page := public.meeting_resolve_booking_link(p_actor,v_slug);
    IF v_page->'bookingPage'->>'hostId' IS DISTINCT FROM p_host::TEXT THEN
        RAISE EXCEPTION 'Booking link not found.' USING ERRCODE='P0404';
    END IF;
    RETURN v_page;
END;
$function$;

REVOKE ALL ON FUNCTION public.meeting_public_record(UUID,BIGINT),
    public.meeting_list_reschedule_slots(BIGINT,UUID,DATE,INTEGER),
    public.meeting_get_host_booking_page(BIGINT,BIGINT)
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.meeting_list_reschedule_slots(BIGINT,UUID,DATE,INTEGER),
    public.meeting_get_host_booking_page(BIGINT,BIGINT) TO tulinkup_backend;
COMMIT;

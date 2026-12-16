BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Shared per-account schedule locks. Every active Meetings reservation and
-- competing legacy write uses these locks; release is automatic at transaction end.
CREATE FUNCTION public.meeting_lock_schedules(p_ids BIGINT[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_id BIGINT;
BEGIN
    -- The conflict reads must see commits made while waiting for a lock.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Schedule writes require read committed isolation.'
            USING ERRCODE = '25001';
    END IF;
    FOR v_id IN SELECT DISTINCT id FROM unnest(p_ids) AS x(id)
                WHERE id IS NOT NULL ORDER BY id
    LOOP
        PERFORM pg_advisory_xact_lock(
            hashtextextended('meeting-schedule:' || v_id::TEXT, 0)
        );
    END LOOP;
END;
$function$;

-- These predicates return only a boolean; no private legacy booking data
-- is exposed. Half-open intervals allow immediately adjacent appointments.
CREATE FUNCTION public.meeting_has_meeting_conflict(
    p_user BIGINT, p_start TIMESTAMPTZ, p_end TIMESTAMPTZ,
    p_excluded UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE SQL VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM public.meeting_meetings m
        WHERE m.status IN ('scheduled', 'live', 'ending')
          AND (p_excluded IS NULL OR m.meeting_id <> p_excluded)
          AND m.starts_at < p_end AND m.ends_at > p_start
          AND (m.host_id = p_user OR EXISTS (
              SELECT 1 FROM public.meeting_participants p
              WHERE p.meeting_id = m.meeting_id
                AND p.user_id = p_user AND p.participant_status = 'accepted'
          ))
    );
$function$;

CREATE FUNCTION public.meeting_has_legacy_conflict(
    p_user BIGINT, p_start TIMESTAMPTZ, p_end TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE SQL VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE (b.student_id = p_user OR b.tutor_id = p_user)
          AND b.status IN ('pending', 'accepted')
          AND ((b.booking_date + b.booking_time) AT TIME ZONE 'America/Toronto') < p_end
          AND ((b.booking_date + b.booking_time) AT TIME ZONE 'America/Toronto')
                + make_interval(mins => b.duration_minutes) > p_start
    ) OR EXISTS (
        SELECT 1 FROM public.campus_volunteer_bookings b
        WHERE (b.student_id = p_user OR b.volunteer_id = p_user)
          AND b.status IN ('pending', 'accepted')
          AND b.starts_at < p_end AND b.ends_at > p_start
    ) OR EXISTS (
        SELECT 1 FROM public.group_classes c
        WHERE c.status IN ('published', 'live')
          AND c.scheduled_at < p_end
          AND c.scheduled_at + make_interval(mins => c.duration_minutes) > p_start
          AND (c.tutor_id = p_user OR EXISTS (
              SELECT 1 FROM public.group_class_enrollments e
              WHERE e.class_id = c.id AND e.student_id = p_user
                AND e.enrollment_status IN ('pending', 'confirmed')
          ))
    );
$function$;

CREATE FUNCTION public.meeting_schedule_conflicts(
    p_user BIGINT, p_start TIMESTAMPTZ, p_end TIMESTAMPTZ,
    p_excluded UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE SQL VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT public.meeting_has_meeting_conflict(p_user, p_start, p_end, p_excluded)
        OR public.meeting_has_legacy_conflict(p_user, p_start, p_end);
$function$;

-- All active meeting time changes are checked, not just appointments.
-- This also covers instant meetings, accepted invitations and future APIs.
CREATE FUNCTION public.meeting_guard_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_ids BIGINT[]; v_id BIGINT;
BEGIN
    IF NEW.status NOT IN ('scheduled', 'live', 'ending') THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status IN ('scheduled', 'live', 'ending')
           AND (OLD.host_id, OLD.starts_at, OLD.ends_at)
               IS NOT DISTINCT FROM (NEW.host_id, NEW.starts_at, NEW.ends_at)
        THEN RETURN NEW; END IF;
    END IF;
    SELECT ARRAY(
        SELECT NEW.host_id UNION
        SELECT p.user_id FROM public.meeting_participants p
        WHERE p.meeting_id = NEW.meeting_id AND p.participant_status = 'accepted'
    ) INTO v_ids;
    PERFORM public.meeting_lock_schedules(v_ids);
    FOREACH v_id IN ARRAY v_ids LOOP
        IF public.meeting_schedule_conflicts(v_id, NEW.starts_at, NEW.ends_at, NEW.meeting_id) THEN
            RAISE EXCEPTION 'Meeting time is already reserved.' USING ERRCODE = 'P0409';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER meeting_guard_schedule
BEFORE INSERT OR UPDATE OF host_id, starts_at, ends_at, status
ON public.meeting_meetings FOR EACH ROW
EXECUTE FUNCTION public.meeting_guard_schedule();

CREATE FUNCTION public.meeting_guard_participant_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_meeting public.meeting_meetings%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        SELECT * INTO v_meeting FROM public.meeting_meetings
        WHERE meeting_id = OLD.meeting_id FOR UPDATE;
        IF FOUND AND v_meeting.meeting_type = 'appointment' THEN
            RAISE EXCEPTION 'Cancel the appointment instead.' USING ERRCODE = 'P0409';
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF (OLD.meeting_id, OLD.user_id) IS DISTINCT FROM (NEW.meeting_id, NEW.user_id) THEN
            RAISE EXCEPTION 'Participant identity is immutable.' USING ERRCODE = 'P0409';
        END IF;
    END IF;
    SELECT * INTO v_meeting FROM public.meeting_meetings
    WHERE meeting_id = NEW.meeting_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;
    IF v_meeting.meeting_type = 'appointment' THEN
        IF TG_OP = 'UPDATE' THEN
            IF (OLD.meeting_id, OLD.user_id, OLD.participant_status)
              IS DISTINCT FROM (NEW.meeting_id, NEW.user_id, NEW.participant_status) THEN
                RAISE EXCEPTION 'Cancel the appointment instead.' USING ERRCODE = 'P0409';
            END IF;
        ELSIF NEW.participant_status <> 'accepted'
           OR NEW.user_id = v_meeting.host_id
           OR EXISTS (SELECT 1 FROM public.meeting_participants p
                      WHERE p.meeting_id = NEW.meeting_id) THEN
            RAISE EXCEPTION 'Appointment participants are fixed.' USING ERRCODE = 'P0409';
        END IF;
    END IF;
    IF NEW.participant_status <> 'accepted'
       OR v_meeting.status NOT IN ('scheduled', 'live', 'ending') THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
        IF (OLD.meeting_id, OLD.user_id, OLD.participant_status)
           IS NOT DISTINCT FROM (NEW.meeting_id, NEW.user_id, NEW.participant_status)
        THEN RETURN NEW; END IF;
    END IF;
    PERFORM public.meeting_lock_schedules(ARRAY[NEW.user_id]);
    IF public.meeting_schedule_conflicts(
        NEW.user_id, v_meeting.starts_at, v_meeting.ends_at, NEW.meeting_id
    ) THEN
        RAISE EXCEPTION 'Meeting time is already reserved.' USING ERRCODE = 'P0409';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER meeting_guard_participant_schedule
BEFORE INSERT OR UPDATE OF meeting_id, user_id, participant_status OR DELETE
ON public.meeting_participants FOR EACH ROW
EXECUTE FUNCTION public.meeting_guard_participant_schedule();

-- Reverse protection: old booking paths cannot schedule over a Meeting.
-- This deliberately does not impose new legacy-versus-legacy restrictions.
-- Changes which leave the same active time/people unchanged are allowed.
CREATE FUNCTION public.meeting_guard_legacy_schedule()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_ids BIGINT[]; v_id BIGINT; v_start TIMESTAMPTZ; v_end TIMESTAMPTZ;
    v_class public.group_classes%ROWTYPE;
BEGIN
    IF TG_TABLE_NAME = 'bookings' THEN
        IF NEW.status NOT IN ('pending', 'accepted') THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status IN ('pending', 'accepted') AND
               (OLD.student_id, OLD.tutor_id, OLD.booking_date, OLD.booking_time, OLD.duration_minutes)
               IS NOT DISTINCT FROM
               (NEW.student_id, NEW.tutor_id, NEW.booking_date, NEW.booking_time, NEW.duration_minutes)
            THEN RETURN NEW; END IF;
        END IF;
        v_ids := ARRAY[NEW.student_id, NEW.tutor_id];
        v_start := (NEW.booking_date + NEW.booking_time) AT TIME ZONE 'America/Toronto';
        v_end := v_start + make_interval(mins => NEW.duration_minutes);
    ELSIF TG_TABLE_NAME = 'campus_volunteer_bookings' THEN
        IF NEW.status NOT IN ('pending', 'accepted') THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status IN ('pending', 'accepted') AND
               (OLD.student_id, OLD.volunteer_id, OLD.starts_at, OLD.ends_at)
               IS NOT DISTINCT FROM (NEW.student_id, NEW.volunteer_id, NEW.starts_at, NEW.ends_at)
            THEN RETURN NEW; END IF;
        END IF;
        v_ids := ARRAY[NEW.student_id, NEW.volunteer_id];
        v_start := NEW.starts_at; v_end := NEW.ends_at;
    ELSIF TG_TABLE_NAME = 'group_classes' THEN
        IF NEW.status NOT IN ('published', 'live') THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' THEN
            IF OLD.status IN ('published', 'live') AND
               (OLD.tutor_id, OLD.scheduled_at, OLD.duration_minutes)
               IS NOT DISTINCT FROM (NEW.tutor_id, NEW.scheduled_at, NEW.duration_minutes)
            THEN RETURN NEW; END IF;
        END IF;
        SELECT ARRAY(
            SELECT NEW.tutor_id UNION
            SELECT e.student_id FROM public.group_class_enrollments e
            WHERE e.class_id = NEW.id AND e.enrollment_status IN ('pending', 'confirmed')
        ) INTO v_ids;
        v_start := NEW.scheduled_at; v_end := v_start + make_interval(mins => NEW.duration_minutes);
    ELSIF TG_TABLE_NAME = 'group_class_enrollments' THEN
        IF NEW.enrollment_status NOT IN ('pending', 'confirmed') THEN RETURN NEW; END IF;
        IF TG_OP = 'UPDATE' THEN
            IF OLD.enrollment_status IN ('pending', 'confirmed') AND
               (OLD.student_id, OLD.class_id) IS NOT DISTINCT FROM (NEW.student_id, NEW.class_id)
            THEN RETURN NEW; END IF;
        END IF;
        -- Serialize with class publication/rescheduling even for direct SQL writers.
        SELECT * INTO v_class FROM public.group_classes
        WHERE id = NEW.class_id FOR SHARE;
        IF NOT FOUND OR v_class.status NOT IN ('published', 'live') THEN RETURN NEW; END IF;
        v_ids := ARRAY[NEW.student_id];
        v_start := v_class.scheduled_at;
        v_end := v_start + make_interval(mins => v_class.duration_minutes);
    ELSE
        RAISE EXCEPTION 'Unexpected schedule table.';
    END IF;

    PERFORM public.meeting_lock_schedules(v_ids);
    FOREACH v_id IN ARRAY v_ids LOOP
        IF public.meeting_has_meeting_conflict(v_id, v_start, v_end) THEN
            -- Existing Campus service already maps exclusion violations to HTTP 409.
            RAISE EXCEPTION 'This time is already reserved.' USING ERRCODE = '23P01';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER meeting_guard_legacy_booking
BEFORE INSERT OR UPDATE OF student_id, tutor_id, booking_date, booking_time, duration_minutes, status
ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.meeting_guard_legacy_schedule();
CREATE TRIGGER meeting_guard_legacy_campus_booking
BEFORE INSERT OR UPDATE OF student_id, volunteer_id, starts_at, ends_at, status
ON public.campus_volunteer_bookings FOR EACH ROW EXECUTE FUNCTION public.meeting_guard_legacy_schedule();
CREATE TRIGGER meeting_guard_legacy_group_class
BEFORE INSERT OR UPDATE OF tutor_id, scheduled_at, duration_minutes, status
ON public.group_classes FOR EACH ROW EXECUTE FUNCTION public.meeting_guard_legacy_schedule();
CREATE TRIGGER meeting_guard_legacy_group_enrollment
BEFORE INSERT OR UPDATE OF student_id, class_id, enrollment_status
ON public.group_class_enrollments FOR EACH ROW EXECUTE FUNCTION public.meeting_guard_legacy_schedule();

-- Private booking-page context. Locking the enabled settings prevents a concurrent
-- settings update from changing the conditions during an appointment write.
CREATE FUNCTION public.meeting_booking_context(p_actor BIGINT, p_slug TEXT)
RETURNS TABLE(host_id BIGINT, slug TEXT, title TEXT, description TEXT, time_zone TEXT)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    IF NOT public.meeting_valid_booking_slug(p_slug) THEN
        RAISE EXCEPTION 'Booking link not found.' USING ERRCODE = 'P0404';
    END IF;
    RETURN QUERY
        SELECT l.user_id, l.slug, l.title, l.description, p.time_zone
        FROM public.meeting_booking_links l
        JOIN public.meeting_preferences p ON p.user_id = l.user_id
        JOIN public.users u ON u.id = l.user_id
        WHERE l.slug = p_slug AND l.is_enabled AND p.appointments_enabled
          AND public.meeting_is_eligible_user(l.user_id)
          AND NOT public.meeting_users_are_blocked(p_actor, l.user_id)
        FOR SHARE OF l, p, u;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking link not found.' USING ERRCODE = 'P0404';
    END IF;
END;
$function$;

CREATE FUNCTION public.meeting_validate_appointment_duration(p_duration INTEGER)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    IF p_duration IS NULL OR p_duration NOT BETWEEN 15 AND 120 OR p_duration % 15 <> 0 THEN
        RAISE EXCEPTION 'Invalid appointment duration.' USING ERRCODE = '22023';
    END IF;
END;
$function$;

-- Convert wall-clock starts in the host's zone and reject nonexistent local
-- times or slots crossing a daylight-saving discontinuity. For repeated wall
-- times use PostgreSQL's canonical offset consistently for listing and booking.
CREATE FUNCTION public.meeting_slot_is_available(
    p_host BIGINT, p_zone TEXT, p_start TIMESTAMPTZ, p_duration INTEGER,
    p_actor BIGINT, p_excluded UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_local TIMESTAMP; v_end TIMESTAMPTZ; v_local_end TIMESTAMP;
BEGIN
    PERFORM public.meeting_validate_appointment_duration(p_duration);
    IF p_start IS NULL OR NOT isfinite(p_start)
       OR p_start <= clock_timestamp() OR p_start > clock_timestamp() + INTERVAL '365 days'
    THEN RETURN FALSE; END IF;
    v_local := p_start AT TIME ZONE p_zone;
    v_end := p_start + make_interval(mins => p_duration);
    v_local_end := v_end AT TIME ZONE p_zone;
    IF extract(second FROM v_local) <> 0 OR extract(minute FROM v_local)::INTEGER % 15 <> 0
       OR (v_local AT TIME ZONE p_zone) <> p_start
       OR v_local_end - v_local <> make_interval(mins => p_duration)
    THEN RETURN FALSE; END IF;
    RETURN EXISTS (
        SELECT 1 FROM public.meeting_availability a
        WHERE a.user_id = p_host AND a.is_enabled
          AND a.day_of_week = extract(isodow FROM v_local)::INTEGER
          AND v_local >= v_local::DATE + a.start_time
          AND v_local_end <= v_local::DATE + a.end_time
    )
    AND NOT public.meeting_schedule_conflicts(p_host, p_start, v_end, p_excluded)
    AND NOT public.meeting_schedule_conflicts(p_actor, p_start, v_end, p_excluded);
END;
$function$;

CREATE FUNCTION public.meeting_list_booking_slots(
    p_actor BIGINT, p_slug TEXT, p_date DATE, p_duration INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_context RECORD; v_today DATE; v_slots JSONB;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_validate_appointment_duration(p_duration);
    PERFORM public.meeting_check_rate(p_actor, 'read');
    SELECT * INTO v_context FROM public.meeting_booking_context(p_actor, p_slug);
    v_today := (clock_timestamp() AT TIME ZONE v_context.time_zone)::DATE;
    IF p_date IS NULL OR NOT isfinite(p_date) OR p_date < v_today OR p_date > v_today + 365 THEN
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
        v_context.host_id, v_context.time_zone, candidate, p_duration, p_actor
    );
    RETURN jsonb_build_object(
        'hostId', v_context.host_id::TEXT, 'timeZone', v_context.time_zone,
        'date', p_date, 'durationMinutes', p_duration, 'freeOfCharge', TRUE,
        'slots', v_slots
    );
END;
$function$;

-- Opt-in published availability is consent to immediately confirmed free
-- appointments. The expected host prevents a reused slug redirecting a stale form.
CREATE FUNCTION public.meeting_book_appointment(
    p_actor BIGINT, p_slug TEXT, p_expected_host BIGINT,
    p_start TIMESTAMPTZ, p_duration INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_context RECORD; v_id UUID;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_validate_appointment_duration(p_duration);
    PERFORM public.meeting_check_rate(p_actor, 'book');
    SELECT * INTO v_context FROM public.meeting_booking_context(p_actor, p_slug);
    IF p_expected_host IS DISTINCT FROM v_context.host_id THEN
        RAISE EXCEPTION 'Booking link has changed.' USING ERRCODE = 'P0409';
    END IF;
    IF p_actor = v_context.host_id THEN
        RAISE EXCEPTION 'You cannot book yourself.' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('meeting-availability:' || v_context.host_id::TEXT, 0));
    PERFORM public.meeting_lock_schedules(ARRAY[p_actor, v_context.host_id]);
    IF public.meeting_users_are_blocked(p_actor, v_context.host_id)
       OR NOT public.meeting_slot_is_available(
           v_context.host_id, v_context.time_zone, p_start, p_duration, p_actor
       ) THEN
        RAISE EXCEPTION 'Appointment time is unavailable.' USING ERRCODE = 'P0409';
    END IF;

    INSERT INTO public.meeting_meetings
        (host_id, title, description, meeting_type, meeting_mode, status, starts_at, ends_at, max_participants)
    VALUES
        (v_context.host_id, v_context.title, v_context.description, 'appointment', 'one_on_one',
         'scheduled', p_start, p_start + make_interval(mins => p_duration), 2)
    RETURNING meeting_id INTO v_id;
    INSERT INTO public.meeting_participants (meeting_id, user_id, participant_status, responded_at)
    VALUES (v_id, p_actor, 'accepted', clock_timestamp());
    INSERT INTO public.meeting_audit_events (meeting_id, actor_id, event_type)
    VALUES (v_id, p_actor, 'meeting_created'), (v_id, p_actor, 'participant_accepted');
    RETURN public.meeting_public_record(v_id, p_actor);
END;
$function$;

-- The original slot remains reserved until the new slot is checked and the
-- transaction commits. Either participant may reschedule while both retain access.
CREATE FUNCTION public.meeting_reschedule_appointment(
    p_actor BIGINT, p_meeting UUID, p_start TIMESTAMPTZ, p_duration INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_meeting public.meeting_meetings%ROWTYPE; v_booker BIGINT;
        v_slug TEXT; v_context RECORD;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_validate_appointment_duration(p_duration);
    PERFORM public.meeting_check_rate(p_actor, 'book');
    SELECT * INTO v_meeting FROM public.meeting_meetings
    WHERE meeting_id = p_meeting AND meeting_type = 'appointment' FOR UPDATE;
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
    PERFORM pg_advisory_xact_lock(hashtextextended('meeting-availability:' || v_meeting.host_id::TEXT, 0));
    PERFORM public.meeting_lock_schedules(ARRAY[v_booker, v_meeting.host_id]);
    IF NOT public.meeting_slot_is_available(
        v_meeting.host_id, v_context.time_zone, p_start, p_duration, v_booker, p_meeting
    ) THEN RAISE EXCEPTION 'Appointment time is unavailable.' USING ERRCODE = 'P0409'; END IF;
    IF v_meeting.starts_at = p_start AND v_meeting.ends_at = p_start + make_interval(mins => p_duration)
    THEN RETURN public.meeting_public_record(p_meeting, p_actor); END IF;
    UPDATE public.meeting_meetings SET starts_at = p_start,
        ends_at = p_start + make_interval(mins => p_duration), updated_at = clock_timestamp()
    WHERE meeting_id = p_meeting;
    INSERT INTO public.meeting_audit_events (meeting_id, actor_id, event_type)
    VALUES (p_meeting, p_actor, 'meeting_updated');
    RETURN public.meeting_public_record(p_meeting, p_actor);
END;
$function$;

-- Both original parties can release their reservation, even if the host
-- disabled the booking page or either party blocked the other. No private
-- record is revealed when the normal meeting access predicate denies access.
CREATE FUNCTION public.meeting_cancel_appointment(p_actor BIGINT, p_meeting UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_meeting public.meeting_meetings%ROWTYPE;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_check_rate(p_actor, 'update');
    SELECT * INTO v_meeting FROM public.meeting_meetings m
    WHERE m.meeting_id = p_meeting AND m.meeting_type = 'appointment'
      AND (m.host_id = p_actor OR EXISTS (
          SELECT 1 FROM public.meeting_participants p
          WHERE p.meeting_id = m.meeting_id AND p.user_id = p_actor
            AND p.participant_status = 'accepted'
      )) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Appointment not found.' USING ERRCODE = 'P0404'; END IF;
    IF v_meeting.status = 'scheduled' THEN
        UPDATE public.meeting_meetings SET status = 'cancelled',
            cancelled_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE meeting_id = p_meeting RETURNING * INTO v_meeting;
        INSERT INTO public.meeting_audit_events (meeting_id, actor_id, event_type)
        VALUES (p_meeting, p_actor, 'meeting_cancelled');
    ELSIF v_meeting.status <> 'cancelled' THEN
        RAISE EXCEPTION 'Appointment cannot be cancelled.' USING ERRCODE = 'P0409';
    END IF;
    RETURN COALESCE(public.meeting_public_record(p_meeting, p_actor),
        jsonb_build_object('meetingId', p_meeting, 'status', 'cancelled',
                           'cancelledAt', v_meeting.cancelled_at));
END;
$function$;

REVOKE ALL ON FUNCTION
    public.meeting_lock_schedules(BIGINT[]),
    public.meeting_has_meeting_conflict(BIGINT, TIMESTAMPTZ, TIMESTAMPTZ, UUID),
    public.meeting_has_legacy_conflict(BIGINT, TIMESTAMPTZ, TIMESTAMPTZ),
    public.meeting_schedule_conflicts(BIGINT, TIMESTAMPTZ, TIMESTAMPTZ, UUID),
    public.meeting_guard_schedule(),
    public.meeting_guard_participant_schedule(),
    public.meeting_guard_legacy_schedule(),
    public.meeting_booking_context(BIGINT, TEXT),
    public.meeting_validate_appointment_duration(INTEGER),
    public.meeting_slot_is_available(BIGINT, TEXT, TIMESTAMPTZ, INTEGER, BIGINT, UUID),
    public.meeting_list_booking_slots(BIGINT, TEXT, DATE, INTEGER),
    public.meeting_book_appointment(BIGINT, TEXT, BIGINT, TIMESTAMPTZ, INTEGER),
    public.meeting_reschedule_appointment(BIGINT, UUID, TIMESTAMPTZ, INTEGER),
    public.meeting_cancel_appointment(BIGINT, UUID)
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_list_booking_slots(BIGINT, TEXT, DATE, INTEGER),
    public.meeting_book_appointment(BIGINT, TEXT, BIGINT, TIMESTAMPTZ, INTEGER),
    public.meeting_reschedule_appointment(BIGINT, UUID, TIMESTAMPTZ, INTEGER),
    public.meeting_cancel_appointment(BIGINT, UUID)
TO tulinkup_backend;

-- No existing conflicting reservations are silently grandfathered or deleted.
-- The trigger DDL holds table locks until this transaction ends.
DO $function$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.meeting_meetings m
        CROSS JOIN LATERAL (
            SELECT m.host_id AS user_id UNION
            SELECT p.user_id FROM public.meeting_participants p
            WHERE p.meeting_id = m.meeting_id AND p.participant_status = 'accepted'
        ) AS people
        WHERE m.status IN ('scheduled', 'live', 'ending')
          AND m.ends_at > clock_timestamp()
          AND public.meeting_schedule_conflicts(
              people.user_id, m.starts_at, m.ends_at, m.meeting_id
          )
    ) THEN
        RAISE EXCEPTION 'Existing active Meetings conflict with a reservation. Review manually before applying 087.'
            USING ERRCODE = 'P0409';
    END IF;
END;
$function$;

COMMIT;

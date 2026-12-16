BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Existing notification event types are preserved. Meetings notifications carry
-- no participant names, titles, room credentials or appointment details.
ALTER TABLE public.in_app_notifications
    DROP CONSTRAINT in_app_notifications_event_type_check,
    ADD CONSTRAINT in_app_notifications_event_type_check CHECK (event_type IN (
        'account_suspended','account_removed','account_reactivated',
        'tutor_approved','tutor_rejected',
        'booking_requested_student','booking_requested_tutor',
        'booking_accepted_student','booking_accepted_tutor',
        'booking_declined_student','booking_declined_tutor',
        'booking_cancelled_student','booking_cancelled_tutor',
        'booking_completed_student','booking_completed_tutor',
        'session_reminder_60_student','session_reminder_60_tutor',
        'session_reminder_15_student','session_reminder_15_tutor',
        'classroom_started_student','classroom_student_joined_tutor',
        'session_missed_student','session_missed_tutor',
        'meeting_invitation','meeting_invitation_accepted','meeting_invitation_declined',
        'meeting_participant_left','meeting_participant_removed',
        'meeting_appointment_booked','meeting_changed','meeting_cancelled','meeting_started'
    ));

-- Scope is supplied only by the server, locally within its RPC transaction;
-- migrations, direct maintenance operations and rolled-back tests send nothing
-- unless the trusted operator deliberately supplies a test scope.
CREATE FUNCTION public.meeting_notify(p_recipient BIGINT, p_event TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_scope TEXT := nullif(current_setting('tulinkup.meeting_notification_scope', TRUE), '');
BEGIN
    IF v_scope IS NULL THEN RETURN; END IF;
    IF char_length(v_scope) NOT BETWEEN 1 AND 300 THEN
        RAISE EXCEPTION 'Invalid meeting notification scope.' USING ERRCODE = '22023';
    END IF;
    IF public.meeting_is_eligible_user(p_recipient) THEN
        INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type)
        VALUES(gen_random_uuid(),p_recipient,v_scope,p_event);
    END IF;
END;
$function$;

CREATE FUNCTION public.meeting_notify_participant()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE m public.meeting_meetings%ROWTYPE;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.participant_status = NEW.participant_status THEN RETURN NEW; END IF;
    END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=NEW.meeting_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    IF TG_OP='INSERT' AND m.meeting_type='appointment' AND NEW.participant_status='accepted' THEN
        PERFORM public.meeting_notify(m.host_id,'meeting_appointment_booked');
    ELSIF NEW.participant_status='invited' THEN
        PERFORM public.meeting_notify(NEW.user_id,'meeting_invitation');
    ELSIF NEW.participant_status='accepted' THEN
        PERFORM public.meeting_notify(m.host_id,'meeting_invitation_accepted');
    ELSIF NEW.participant_status='declined' THEN
        PERFORM public.meeting_notify(m.host_id,'meeting_invitation_declined');
    ELSIF NEW.participant_status='left' THEN
        PERFORM public.meeting_notify(m.host_id,'meeting_participant_left');
    ELSIF NEW.participant_status='removed' THEN
        PERFORM public.meeting_notify(NEW.user_id,'meeting_participant_removed');
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER meeting_notify_participant AFTER INSERT OR UPDATE OF participant_status
ON public.meeting_participants FOR EACH ROW
EXECUTE FUNCTION public.meeting_notify_participant();

CREATE FUNCTION public.meeting_notify_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE v_event TEXT; v_user BIGINT;
BEGIN
    v_event := CASE NEW.event_type
      WHEN 'meeting_updated' THEN 'meeting_changed'
      WHEN 'meeting_cancelled' THEN 'meeting_cancelled'
      WHEN 'meeting_started' THEN 'meeting_started'
      ELSE NULL END;
    IF v_event IS NULL THEN RETURN NEW; END IF;
    FOR v_user IN
        SELECT user_id FROM (
            SELECT host_id AS user_id FROM public.meeting_meetings WHERE meeting_id=NEW.meeting_id
            UNION
            SELECT user_id FROM public.meeting_participants WHERE meeting_id=NEW.meeting_id
              AND participant_status IN ('invited','accepted')
        ) p WHERE p.user_id IS DISTINCT FROM NEW.actor_id
    LOOP
        PERFORM public.meeting_notify(v_user,v_event);
    END LOOP;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER meeting_notify_change AFTER INSERT ON public.meeting_audit_events
FOR EACH ROW EXECUTE FUNCTION public.meeting_notify_change();

-- Invited accounts can view meeting information but never gain room access
-- until accepted. Live access stops at the scheduled end, not at a grace period.
CREATE FUNCTION public.meeting_room_can_join(p_actor BIGINT,p_meeting UUID)
RETURNS BOOLEAN LANGUAGE SQL VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
      SELECT 1 FROM public.meeting_meetings m
      WHERE m.meeting_id=p_meeting AND m.status='live'
        AND m.starts_at - INTERVAL '15 minutes' <= clock_timestamp()
        AND m.ends_at > clock_timestamp()
        AND public.meeting_can_access(p_actor,p_meeting)
        AND (m.host_id=p_actor OR EXISTS (
          SELECT 1 FROM public.meeting_participants p
          WHERE p.meeting_id=m.meeting_id AND p.user_id=p_actor
            AND p.participant_status='accepted'
        ))
    );
$function$;

-- Only the backend may ask for a fresh authorization decision. Used after
-- signing and by the verified provider webhook, without consuming UI rate limits.
CREATE FUNCTION public.meeting_room_authorized(p_actor BIGINT,p_meeting UUID)
RETURNS BOOLEAN LANGUAGE SQL VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT public.meeting_room_can_join(p_actor,p_meeting);
$function$;

CREATE FUNCTION public.meeting_room_action(p_actor BIGINT,p_meeting UUID,p_action TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE m public.meeting_meetings%ROWTYPE; v_now TIMESTAMPTZ;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    IF p_meeting IS NULL OR p_action IS NULL OR p_action NOT IN ('status','start','join','end') THEN
        RAISE EXCEPTION 'Invalid meeting room action.' USING ERRCODE='22023';
    END IF;
    PERFORM public.meeting_check_rate(p_actor, CASE WHEN p_action='status' THEN 'read' ELSE 'join' END);
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=p_meeting FOR UPDATE;
    IF NOT FOUND OR NOT public.meeting_can_access(p_actor,p_meeting) THEN
        RAISE EXCEPTION 'Meeting room not found.' USING ERRCODE='P0404';
    END IF;
    v_now := clock_timestamp();

    IF p_action='start' THEN
        IF m.host_id<>p_actor THEN RAISE EXCEPTION 'Only the host can start.' USING ERRCODE='42501'; END IF;
        IF m.status NOT IN ('scheduled','live')
           OR v_now < m.starts_at - INTERVAL '15 minutes' OR v_now >= m.ends_at THEN
            RAISE EXCEPTION 'Meeting cannot be started now.' USING ERRCODE='P0409';
        END IF;
        IF m.status='scheduled' THEN
            UPDATE public.meeting_meetings SET status='live',started_at=v_now,updated_at=v_now
            WHERE meeting_id=p_meeting RETURNING * INTO m;
            INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type)
            VALUES(p_meeting,p_actor,'meeting_started');
        END IF;
    ELSIF p_action='join' THEN
        IF NOT public.meeting_room_can_join(p_actor,p_meeting) THEN
            RAISE EXCEPTION 'Meeting cannot be joined now.' USING ERRCODE='P0409';
        END IF;
    ELSIF p_action='end' THEN
        IF m.host_id<>p_actor THEN RAISE EXCEPTION 'Only the host can end.' USING ERRCODE='42501'; END IF;
        IF m.status='live' THEN
            UPDATE public.meeting_meetings SET status='ending',updated_at=v_now
            WHERE meeting_id=p_meeting RETURNING * INTO m;
            INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type)
            VALUES(p_meeting,p_actor,'meeting_ending');
        ELSIF m.status NOT IN ('ending','completed') THEN
            RAISE EXCEPTION 'Meeting cannot be ended.' USING ERRCODE='P0409';
        END IF;
    END IF;

    RETURN jsonb_build_object(
      'meetingId',m.meeting_id,'status',m.status,'isHost',m.host_id=p_actor,
      'startsAt',m.starts_at,'endsAt',m.ends_at,'startedAt',m.started_at,
      'endedAt',m.ended_at,'maxParticipants',m.max_participants,
      'canStart',m.host_id=p_actor AND m.status='scheduled'
         AND clock_timestamp()>=m.starts_at-INTERVAL '15 minutes' AND clock_timestamp()<m.ends_at,
      'canJoin',public.meeting_room_can_join(p_actor,p_meeting),
      'canEnd',m.host_id=p_actor AND m.status IN ('live','ending'),
      'participantName',(SELECT full_name FROM public.users WHERE id=p_actor)
    );
END;
$function$;

-- The provider worker can process running/ending and elapsed scheduled
-- meetings. Inventory discovery separately catches recreated or orphan rooms.
CREATE FUNCTION public.meeting_room_cleanup_candidates()
RETURNS TABLE(meeting_id UUID)
LANGUAGE SQL STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT m.meeting_id FROM public.meeting_meetings m
    WHERE m.status IN ('live','ending')
       OR (m.status='scheduled' AND m.ends_at<=clock_timestamp())
    ORDER BY m.ends_at,m.meeting_id LIMIT 250;
$function$;

-- The worker must verify room deletion before passing p_finish=true.
-- Completion is idempotent; a failed provider call leaves 'ending' for retry.
CREATE FUNCTION public.meeting_room_reconcile(p_meeting UUID,p_enabled BOOLEAN,p_finish BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE m public.meeting_meetings%ROWTYPE; v_now TIMESTAMPTZ; v_allowed JSONB;
BEGIN
    IF p_meeting IS NULL OR p_enabled IS NULL OR p_finish IS NULL THEN
        RAISE EXCEPTION 'Invalid room reconciliation.' USING ERRCODE='22023';
    END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=p_meeting FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('meetingId',p_meeting,'status','missing','shouldClose',TRUE,'allowedIds','[]'::JSONB);
    END IF;
    v_now := clock_timestamp();
    IF m.status='scheduled' AND m.ends_at<=v_now THEN
        UPDATE public.meeting_meetings SET status='expired',updated_at=v_now
        WHERE meeting_id=p_meeting RETURNING * INTO m;
        INSERT INTO public.meeting_audit_events(meeting_id,event_type)
        VALUES(p_meeting,'meeting_expired');
    ELSIF m.status='live' AND (NOT p_enabled OR m.ends_at<=v_now OR NOT public.meeting_is_eligible_user(m.host_id)) THEN
        UPDATE public.meeting_meetings SET status='ending',updated_at=v_now
        WHERE meeting_id=p_meeting RETURNING * INTO m;
        INSERT INTO public.meeting_audit_events(meeting_id,event_type)
        VALUES(p_meeting,'meeting_ending');
    END IF;
    IF p_finish AND m.status='ending' THEN
        UPDATE public.meeting_meetings SET status='completed',ended_at=GREATEST(v_now,started_at),updated_at=v_now
        WHERE meeting_id=p_meeting RETURNING * INTO m;
        INSERT INTO public.meeting_audit_events(meeting_id,event_type)
        VALUES(p_meeting,'meeting_completed');
    END IF;
    SELECT COALESCE(jsonb_agg(x.user_id::TEXT),'[]'::JSONB) INTO v_allowed
    FROM (SELECT m.host_id AS user_id UNION
          SELECT user_id FROM public.meeting_participants WHERE meeting_id=p_meeting AND participant_status='accepted') x
    WHERE p_enabled AND public.meeting_room_can_join(x.user_id,p_meeting);
    RETURN jsonb_build_object('meetingId',p_meeting,'status',m.status,
      'shouldClose',m.status<>'live' OR NOT p_enabled,'allowedIds',v_allowed);
END;
$function$;

REVOKE ALL ON FUNCTION
    public.meeting_notify(BIGINT,TEXT),
    public.meeting_notify_participant(),
    public.meeting_notify_change(),
    public.meeting_room_can_join(BIGINT,UUID),
    public.meeting_room_authorized(BIGINT,UUID),
    public.meeting_room_action(BIGINT,UUID,TEXT),
    public.meeting_room_cleanup_candidates(),
    public.meeting_room_reconcile(UUID,BOOLEAN,BOOLEAN)
FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION
    public.meeting_room_authorized(BIGINT,UUID),
    public.meeting_room_action(BIGINT,UUID,TEXT),
    public.meeting_room_cleanup_candidates(),
    public.meeting_room_reconcile(UUID,BOOLEAN,BOOLEAN)
TO tulinkup_backend;
COMMIT;

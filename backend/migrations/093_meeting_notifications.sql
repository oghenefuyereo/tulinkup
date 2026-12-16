BEGIN;
SET LOCAL lock_timeout='5s';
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
        'meeting_appointment_booked','meeting_changed','meeting_cancelled','meeting_started',
        'meeting_scheduled','meeting_join_confirmed','meeting_reminder_60','meeting_reminder_15'
    ));

-- A record is assigned to a single notification environment. Do not scan other
-- environments' meetings, or retroactively email recipients of old meetings.
CREATE TABLE public.meeting_notification_scopes (
    meeting_id UUID PRIMARY KEY REFERENCES public.meeting_meetings(meeting_id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK(length(scope) BETWEEN 1 AND 255)
);
CREATE INDEX meeting_notification_scopes_scope_idx ON public.meeting_notification_scopes(scope,meeting_id);

-- Application-encrypted (AES-GCM) address and bearer link token, bound to scope,
-- meeting and invitation. This is needed only for email-only invitees.
CREATE TABLE public.meeting_notification_email_payloads (
    invitation_id UUID PRIMARY KEY REFERENCES public.meeting_invitation_links(invitation_id) ON DELETE CASCADE,
    registered_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
    encrypted_payload TEXT NOT NULL CHECK(length(encrypted_payload) BETWEEN 32 AND 4096),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.meeting_notification_jobs (
    job_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    meeting_id UUID NOT NULL REFERENCES public.meeting_meetings(meeting_id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK(length(scope) BETWEEN 1 AND 255),
    recipient_key TEXT NOT NULL,
    recipient_user_id BIGINT REFERENCES public.users(id) ON DELETE CASCADE,
    invitation_id UUID REFERENCES public.meeting_invitation_links(invitation_id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK(event_type IN ('meeting_scheduled','meeting_invitation','meeting_join_confirmed','meeting_changed','meeting_reminder_60','meeting_reminder_15','email_invitation','email_reminder_15')),
    scheduled_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','leased','sent','skipped','failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
    lease_id UUID,
    lease_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    completed_at TIMESTAMPTZ,
    CHECK ((recipient_user_id IS NULL) <> (invitation_id IS NULL)),
    CHECK ((status='leased')=(lease_id IS NOT NULL AND lease_until IS NOT NULL)),
    UNIQUE(scope,meeting_id,recipient_key,event_type,scheduled_at)
);
CREATE INDEX meeting_notification_jobs_due_idx ON public.meeting_notification_jobs(scope,next_attempt_at,job_id)
WHERE status IN ('pending','leased');
ALTER TABLE public.meeting_notification_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_notification_email_payloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_notification_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_notification_scopes,public.meeting_notification_email_payloads,public.meeting_notification_jobs
FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.meeting_notice_scope(p_meeting UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT;
BEGIN
    IF current_setting('tulinkup.meeting_notifications_enabled',true) IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
    s:=public.meeting_invitation_scope();
    INSERT INTO public.meeting_notification_scopes(meeting_id,scope) VALUES(p_meeting,s)
    ON CONFLICT(meeting_id) DO NOTHING;
    IF EXISTS(SELECT 1 FROM public.meeting_notification_scopes WHERE meeting_id=p_meeting AND scope=s)
    THEN RETURN s; END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION public.meeting_queue_notice(p_scope TEXT,p_meeting UUID,p_user BIGINT,p_invitation UUID,
    p_key TEXT,p_event TEXT,p_start TIMESTAMPTZ,p_expiry TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp
AS $$
BEGIN
    INSERT INTO public.meeting_notification_jobs(meeting_id,scope,recipient_key,recipient_user_id,invitation_id,event_type,scheduled_at,expires_at)
    VALUES(p_meeting,p_scope,p_key,p_user,p_invitation,p_event,p_start,p_expiry)
    ON CONFLICT(scope,meeting_id,recipient_key,event_type,scheduled_at) DO NOTHING;
    RETURN FOUND;
END;
$$;

CREATE FUNCTION public.meeting_queue_registered_notice(p_scope TEXT,p_meeting UUID,p_user BIGINT,p_event TEXT,p_start TIMESTAMPTZ,p_expiry TIMESTAMPTZ,p_in_app BOOLEAN)
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER
SET search_path=pg_catalog,pg_temp
AS $$
BEGIN
    IF NOT public.meeting_can_access(p_user,p_meeting) THEN RETURN; END IF;
    IF public.meeting_queue_notice(p_scope,p_meeting,p_user,NULL,'u:'||p_user::TEXT,p_event,p_start,p_expiry) THEN
        IF p_in_app THEN PERFORM public.meeting_notify(p_user,p_event); END IF;
    END IF;
END;
$$;

-- Meeting/appointment schedule confirmations. Updates to appointment start time
-- enqueue a new confirmation; old jobs fail the send-time schedule check.
CREATE FUNCTION public.meeting_notice_schedule()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT; u BIGINT;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF OLD.starts_at=NEW.starts_at THEN RETURN NEW; END IF;
    END IF;
    IF NEW.meeting_type='instant' AND TG_OP='INSERT' THEN RETURN NEW; END IF;
    IF NEW.status<>'scheduled' THEN RETURN NEW; END IF;
    s:=public.meeting_notice_scope(NEW.meeting_id);
    IF s IS NULL THEN RETURN NEW; END IF;
    IF TG_OP='INSERT' THEN
        PERFORM public.meeting_queue_registered_notice(s,NEW.meeting_id,NEW.host_id,'meeting_scheduled',NEW.starts_at,NEW.ends_at,NEW.meeting_type<>'appointment');
    ELSE
        FOR u IN SELECT user_id FROM (
          SELECT NEW.host_id AS user_id UNION
          SELECT p.user_id FROM public.meeting_participants p WHERE p.meeting_id=NEW.meeting_id AND p.participant_status IN ('invited','accepted')
        ) recipients LOOP
          PERFORM public.meeting_queue_registered_notice(s,NEW.meeting_id,u,'meeting_changed',NEW.starts_at,NEW.ends_at,false);
        END LOOP;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER meeting_notice_schedule AFTER INSERT OR UPDATE OF starts_at ON public.meeting_meetings
FOR EACH ROW EXECUTE FUNCTION public.meeting_notice_schedule();

CREATE FUNCTION public.meeting_notice_participant()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT; m public.meeting_meetings%ROWTYPE;
BEGIN
    IF TG_OP='UPDATE' THEN
      IF OLD.participant_status=NEW.participant_status THEN RETURN NEW; END IF;
    END IF;
    IF NEW.participant_status NOT IN ('invited','accepted') THEN RETURN NEW; END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=NEW.meeting_id;
    IF NOT FOUND OR m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp() THEN RETURN NEW; END IF;
    s:=public.meeting_notice_scope(NEW.meeting_id);
    IF s IS NULL THEN RETURN NEW; END IF;
    IF NEW.participant_status='invited' THEN
      -- Email-link registration queues its own recipient-bound email; the
      -- existing in-app notification trigger still announces the invitation.
      IF current_setting('tulinkup.meeting_email_link_registration',true) IS DISTINCT FROM 'true' THEN
        PERFORM public.meeting_queue_registered_notice(s,m.meeting_id,NEW.user_id,'meeting_invitation',m.starts_at,m.ends_at,false);
      END IF;
    ELSE
      PERFORM public.meeting_queue_registered_notice(s,m.meeting_id,NEW.user_id,'meeting_join_confirmed',m.starts_at,m.ends_at,true);
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER meeting_notice_participant AFTER INSERT OR UPDATE OF participant_status ON public.meeting_participants
FOR EACH ROW EXECUTE FUNCTION public.meeting_notice_participant();

-- Called in the same transaction as the 092 invitation RPC, before commit. Only
-- a permitted email is registered. Existing accounts receive an in-app invite.
CREATE FUNCTION public.meeting_register_invitation_notice(p_actor BIGINT,p_meeting UUID,p_invitation UUID,p_email TEXT,p_payload TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT; m public.meeting_meetings%ROWTYPE; i public.meeting_invitation_links%ROWTYPE; u BIGINT; st TEXT;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    IF p_email IS NULL OR length(p_email)>254 OR p_payload IS NULL OR length(p_payload) NOT BETWEEN 32 AND 4096
    THEN RAISE EXCEPTION 'Invalid email invitation.' USING ERRCODE='22023'; END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=p_meeting AND host_id=p_actor FOR UPDATE;
    IF NOT FOUND OR m.meeting_type='appointment' OR m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp()
    THEN RAISE EXCEPTION 'Invitation unavailable.' USING ERRCODE='P0404'; END IF;
    s:=public.meeting_notice_scope(p_meeting);
    IF s IS NULL THEN RAISE EXCEPTION 'Invitation unavailable.' USING ERRCODE='P0404'; END IF;
    SELECT * INTO i FROM public.meeting_invitation_links WHERE invitation_id=p_invitation AND meeting_id=p_meeting AND scope=s AND kind='email' FOR UPDATE;
    IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.redeemed_at IS NOT NULL OR i.expires_at<=clock_timestamp()
    THEN RAISE EXCEPTION 'Invitation unavailable.' USING ERRCODE='P0404'; END IF;
    SELECT id INTO u FROM public.users WHERE lower(btrim(email))=p_email ORDER BY id LIMIT 1;
    IF u IS NOT NULL THEN
      IF NOT public.meeting_can_invite(p_actor,u) THEN RETURN jsonb_build_object('expiresAt',i.expires_at); END IF;
      SELECT participant_status INTO st FROM public.meeting_participants WHERE meeting_id=p_meeting AND user_id=u;
      IF st IN ('declined','left','removed','accepted') THEN RETURN jsonb_build_object('expiresAt',i.expires_at); END IF;
      IF st IS NULL THEN
        IF (SELECT count(*) FROM public.meeting_participants WHERE meeting_id=p_meeting AND participant_status IN ('invited','accepted'))>=m.max_participants-1
        THEN RAISE EXCEPTION 'Meeting capacity reached.' USING ERRCODE='P0409'; END IF;
        PERFORM set_config('tulinkup.meeting_email_link_registration','true',true);
        INSERT INTO public.meeting_participants(meeting_id,user_id,participant_status) VALUES(p_meeting,u,'invited');
        PERFORM set_config('tulinkup.meeting_email_link_registration','false',true);
        INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type) VALUES(p_meeting,p_actor,'participant_invited');
      END IF;
    END IF;
    -- Email is address-bound, and a scheduled meeting may be more than a week
    -- away. Email invitations now expire at meeting end; share links retain 7d.
    UPDATE public.meeting_invitation_links SET expires_at=m.ends_at WHERE invitation_id=p_invitation;
    INSERT INTO public.meeting_notification_email_payloads(invitation_id,registered_user_id,encrypted_payload)
    VALUES(p_invitation,u,p_payload) ON CONFLICT(invitation_id) DO NOTHING;
    PERFORM public.meeting_queue_notice(s,p_meeting,NULL,p_invitation,'i:'||p_invitation::TEXT,'email_invitation',m.starts_at,m.ends_at);
    RETURN jsonb_build_object('expiresAt',m.ends_at);
END;
$$;

-- Find due reminders, with atomic deduplication across restarts and instances.
-- A 60-minute reminder is not sent if the scheduler missed that window. Pending
-- email links get one 15-minute reminder only, after successful initial email.
CREATE FUNCTION public.meeting_discover_notices()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope(); n TIMESTAMPTZ:=clock_timestamp(); v_row RECORD; total INTEGER:=0;
BEGIN
    IF current_setting('tulinkup.meeting_notifications_enabled',true) IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('queued',0); END IF;
    FOR v_row IN
      SELECT m.meeting_id,m.starts_at,r.user_id,CASE WHEN m.starts_at<=n+interval '15 minutes' THEN 'meeting_reminder_15' ELSE 'meeting_reminder_60' END AS event_type
      FROM public.meeting_notification_scopes ns
      JOIN public.meeting_meetings m ON m.meeting_id=ns.meeting_id
      CROSS JOIN LATERAL (
        SELECT m.host_id AS user_id UNION
        SELECT p.user_id FROM public.meeting_participants p WHERE p.meeting_id=m.meeting_id AND p.participant_status='accepted'
      ) r
      WHERE ns.scope=s AND m.status='scheduled' AND m.starts_at>n AND m.starts_at<=n+interval '60 minutes'
        AND public.meeting_can_access(r.user_id,m.meeting_id)
        AND NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs j WHERE j.scope=s AND j.meeting_id=m.meeting_id
          AND j.recipient_key='u:'||r.user_id::TEXT AND j.scheduled_at=m.starts_at AND j.event_type=
          CASE WHEN m.starts_at<=n+interval '15 minutes' THEN 'meeting_reminder_15' ELSE 'meeting_reminder_60' END)
        AND NOT EXISTS(
          SELECT 1 FROM public.meeting_notification_jobs j
          JOIN public.meeting_invitation_links i ON i.invitation_id=j.invitation_id
          LEFT JOIN public.meeting_notification_email_payloads ep ON ep.invitation_id=i.invitation_id
          WHERE j.scope=s AND j.meeting_id=m.meeting_id AND j.scheduled_at=m.starts_at
            AND j.event_type='email_reminder_15' AND j.status='sent'
            AND m.starts_at<=n+interval '15 minutes'
            AND (i.redeemed_by=r.user_id OR ep.registered_user_id=r.user_id)
        )
      ORDER BY m.starts_at,m.meeting_id,r.user_id LIMIT 100
    LOOP
      PERFORM public.meeting_queue_registered_notice(s,v_row.meeting_id,v_row.user_id,v_row.event_type,v_row.starts_at,v_row.starts_at,
        NOT (v_row.event_type='meeting_reminder_15' AND EXISTS(
          SELECT 1 FROM public.meeting_notification_jobs j
          JOIN public.meeting_invitation_links i ON i.invitation_id=j.invitation_id
          JOIN public.meeting_notification_email_payloads ep ON ep.invitation_id=i.invitation_id
          WHERE j.scope=s AND j.meeting_id=v_row.meeting_id AND j.scheduled_at=v_row.starts_at
            AND j.event_type='email_reminder_15' AND ep.registered_user_id=v_row.user_id
        )));
      total:=total+1;
    END LOOP;
    FOR v_row IN
      SELECT DISTINCT ON (i.meeting_id,i.recipient_digest)
        i.meeting_id,i.invitation_id,i.recipient_digest,m.starts_at,p.registered_user_id
      FROM public.meeting_invitation_links i
      JOIN public.meeting_notification_email_payloads p USING(invitation_id)
      JOIN public.meeting_meetings m USING(meeting_id)
      WHERE i.scope=s AND i.revoked_at IS NULL AND i.redeemed_at IS NULL AND i.expires_at>n
        AND m.status='scheduled' AND m.starts_at>n AND m.starts_at<=n+interval '15 minutes'
        AND public.meeting_is_eligible_user(m.host_id)
        AND (p.registered_user_id IS NULL OR (public.meeting_can_invite(m.host_id,p.registered_user_id)
             AND EXISTS(SELECT 1 FROM public.meeting_participants x WHERE x.meeting_id=m.meeting_id AND x.user_id=p.registered_user_id AND x.participant_status='invited')))
        AND EXISTS(SELECT 1 FROM public.meeting_notification_jobs j WHERE j.invitation_id=i.invitation_id AND j.event_type='email_invitation' AND j.status='sent')
        AND NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs j WHERE j.scope=s AND j.meeting_id=i.meeting_id
          AND j.recipient_key='e:'||i.recipient_digest AND j.event_type='email_reminder_15' AND j.scheduled_at=m.starts_at)
      ORDER BY i.meeting_id,i.recipient_digest,i.created_at DESC LIMIT 100
    LOOP
      IF public.meeting_queue_notice(s,v_row.meeting_id,NULL,v_row.invitation_id,'e:'||v_row.recipient_digest,'email_reminder_15',v_row.starts_at,v_row.starts_at) THEN
        IF v_row.registered_user_id IS NOT NULL THEN PERFORM public.meeting_notify(v_row.registered_user_id,'meeting_reminder_15'); END IF;
        total:=total+1;
      END IF;
    END LOOP;
    -- Retain encrypted contact data only while a pending invitation can be used.
    DELETE FROM public.meeting_notification_email_payloads p USING public.meeting_invitation_links i,public.meeting_meetings m
    WHERE p.invitation_id=i.invitation_id AND i.meeting_id=m.meeting_id AND i.scope=s
      AND (i.revoked_at IS NOT NULL OR i.redeemed_at IS NOT NULL OR i.expires_at<=n OR m.status IN ('cancelled','completed','expired','ending'));
    RETURN jsonb_build_object('queued',total);
END;
$$;

-- One bounded lease. Jobs are revalidated immediately before sending.
CREATE FUNCTION public.meeting_claim_notice()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope(); j public.meeting_notification_jobs%ROWTYPE; payload TEXT;
BEGIN
    UPDATE public.meeting_notification_jobs SET status='skipped',lease_id=NULL,lease_until=NULL,completed_at=clock_timestamp()
    WHERE scope=s AND status IN ('pending','leased') AND (expires_at<=clock_timestamp() OR (status='leased' AND lease_until<=clock_timestamp() AND attempts>=3));
    SELECT * INTO j FROM public.meeting_notification_jobs
    WHERE scope=s AND expires_at>clock_timestamp() AND attempts<3
      AND ((status='pending' AND next_attempt_at<=clock_timestamp()) OR (status='leased' AND lease_until<=clock_timestamp()))
    ORDER BY next_attempt_at,job_id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN jsonb_build_object('job',NULL); END IF;
    UPDATE public.meeting_notification_jobs SET status='leased',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
    WHERE job_id=j.job_id RETURNING * INTO j;
    IF j.invitation_id IS NOT NULL THEN
      SELECT encrypted_payload INTO payload FROM public.meeting_notification_email_payloads WHERE invitation_id=j.invitation_id;
    END IF;
    RETURN jsonb_build_object('job',jsonb_build_object('jobId',j.job_id,'leaseId',j.lease_id,'meetingId',j.meeting_id,
        'invitationId',j.invitation_id,'encryptedPayload',payload,'eventType',j.event_type));
END;
$$;

CREATE FUNCTION public.meeting_authorize_notice(p_job UUID,p_lease UUID,p_email TEXT,p_token_digest TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope(); j public.meeting_notification_jobs%ROWTYPE; m public.meeting_meetings%ROWTYPE;
        i public.meeting_invitation_links%ROWTYPE; u BIGINT; address TEXT; st TEXT;
BEGIN
    SELECT * INTO j FROM public.meeting_notification_jobs WHERE job_id=p_job AND scope=s AND status='leased' AND lease_id=p_lease AND lease_until>clock_timestamp();
    IF NOT FOUND OR j.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('deliver',false); END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=j.meeting_id;
    IF NOT FOUND OR m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp()
       OR j.scheduled_at<>m.starts_at OR NOT public.meeting_is_eligible_user(m.host_id)
       OR (j.event_type LIKE '%reminder%' AND (m.status<>'scheduled' OR m.starts_at<=clock_timestamp()))
    THEN RETURN jsonb_build_object('deliver',false); END IF;
    IF j.recipient_user_id IS NOT NULL THEN
      u:=j.recipient_user_id;
      IF NOT public.meeting_can_access(u,m.meeting_id) THEN RETURN jsonb_build_object('deliver',false); END IF;
      IF u<>m.host_id THEN
        SELECT participant_status INTO st FROM public.meeting_participants WHERE meeting_id=m.meeting_id AND user_id=u;
        IF (j.event_type='meeting_invitation' AND (st<>'invited' OR NOT public.meeting_can_invite(m.host_id,u)))
          OR (j.event_type IN ('meeting_reminder_60','meeting_reminder_15','meeting_join_confirmed') AND st<>'accepted')
        THEN RETURN jsonb_build_object('deliver',false); END IF;
      END IF;
      SELECT lower(btrim(email)) INTO address FROM public.users WHERE id=u;
    ELSE
      SELECT * INTO i FROM public.meeting_invitation_links WHERE invitation_id=j.invitation_id AND scope=s;
      IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.redeemed_at IS NOT NULL OR i.expires_at<=clock_timestamp()
         OR i.kind<>'email' OR i.token_digest IS DISTINCT FROM p_token_digest OR p_email IS NULL
         OR NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=i.invitation_id)
      THEN RETURN jsonb_build_object('deliver',false); END IF;
      SELECT id INTO u FROM public.users WHERE lower(btrim(email))=p_email ORDER BY id LIMIT 1;
      IF u IS NOT NULL THEN
        IF NOT public.meeting_can_invite(m.host_id,u) THEN RETURN jsonb_build_object('deliver',false); END IF;
        SELECT participant_status INTO st FROM public.meeting_participants WHERE meeting_id=m.meeting_id AND user_id=u;
        IF st IN ('accepted','declined','removed','left') THEN RETURN jsonb_build_object('deliver',false); END IF;
      END IF;
      IF st IS NULL AND (SELECT count(*) FROM public.meeting_participants WHERE meeting_id=m.meeting_id AND participant_status IN ('accepted','invited'))>=m.max_participants-1
      THEN RETURN jsonb_build_object('deliver',false); END IF;
      address:=p_email;
    END IF;
    IF address IS NULL THEN RETURN jsonb_build_object('deliver',false); END IF;
    RETURN jsonb_build_object('deliver',true,'email',address,'startsAt',m.starts_at,'endsAt',m.ends_at,
      'meetingType',m.meeting_type,'meetingId',m.meeting_id,'eventType',j.event_type);
END;
$$;

CREATE FUNCTION public.meeting_finish_notice(p_job UUID,p_lease UUID,p_result TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope();
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('sent','skipped','retry','failed') THEN RAISE EXCEPTION 'Invalid delivery status.' USING ERRCODE='22023'; END IF;
    UPDATE public.meeting_notification_jobs SET
      status=CASE WHEN p_result='retry' THEN CASE WHEN attempts>=3 OR expires_at<=clock_timestamp() THEN 'failed' ELSE 'pending' END ELSE p_result END,
      next_attempt_at=clock_timestamp()+make_interval(secs=>30*attempts),lease_id=NULL,lease_until=NULL,
      completed_at=CASE WHEN p_result='retry' AND attempts<3 AND expires_at>clock_timestamp() THEN NULL ELSE clock_timestamp() END
    WHERE job_id=p_job AND scope=s AND status='leased' AND lease_id=p_lease AND lease_until>clock_timestamp();
    RETURN jsonb_build_object('updated',FOUND);
END;
$$;

-- Bearer-secret stop operation. No meeting or account metadata is returned,
-- and a shared link cannot be revoked by an ordinary recipient.
CREATE FUNCTION public.meeting_stop_email_invitation(p_token_digest TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope();
BEGIN
    UPDATE public.meeting_invitation_links i SET revoked_at=COALESCE(i.revoked_at,clock_timestamp())
    WHERE i.scope=s AND i.kind='email' AND i.token_digest=p_token_digest
      AND i.redeemed_at IS NULL AND EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads p WHERE p.invitation_id=i.invitation_id);
    RETURN jsonb_build_object('processed',true);
END;
$$;

REVOKE ALL ON FUNCTION public.meeting_notice_scope(UUID),
 public.meeting_queue_notice(TEXT,UUID,BIGINT,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ),
 public.meeting_queue_registered_notice(TEXT,UUID,BIGINT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,BOOLEAN),
 public.meeting_notice_schedule(),public.meeting_notice_participant(),
 public.meeting_register_invitation_notice(BIGINT,UUID,UUID,TEXT,TEXT),
 public.meeting_discover_notices(),public.meeting_claim_notice(),
 public.meeting_authorize_notice(UUID,UUID,TEXT,TEXT),public.meeting_finish_notice(UUID,UUID,TEXT),
 public.meeting_stop_email_invitation(TEXT)
FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.meeting_register_invitation_notice(BIGINT,UUID,UUID,TEXT,TEXT),
 public.meeting_discover_notices(),public.meeting_claim_notice(),
 public.meeting_authorize_notice(UUID,UUID,TEXT,TEXT),public.meeting_finish_notice(UUID,UUID,TEXT),
 public.meeting_stop_email_invitation(TEXT) TO tulinkup_backend;

CREATE OR REPLACE FUNCTION public.meeting_create_invitation_link(
    p_actor BIGINT,p_meeting UUID,p_kind TEXT,p_token_digest TEXT,p_email TEXT,p_recipient_digest TEXT
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    s TEXT := public.meeting_invitation_scope();
    m public.meeting_meetings%ROWTYPE;
    v_id UUID;
    v_expiry TIMESTAMPTZ;
    v_deliver BOOLEAN := FALSE;
    v_count INTEGER;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    IF p_kind IS NULL OR p_kind NOT IN ('email','share')
       OR p_token_digest IS NULL OR p_token_digest !~ '^[a-f0-9]{64}$'
       OR (p_kind='email' AND (p_email IS NULL OR length(p_email)>254 OR p_email<>lower(btrim(p_email))
           OR p_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$'
           OR p_recipient_digest IS NULL OR p_recipient_digest !~ '^[a-f0-9]{64}$'))
       OR (p_kind='share' AND (p_email IS NOT NULL OR p_recipient_digest IS NOT NULL))
    THEN RAISE EXCEPTION 'Invalid invitation.' USING ERRCODE='22023'; END IF;
    PERFORM public.meeting_check_rate(p_actor,'invite');
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=p_meeting AND host_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meeting not found.' USING ERRCODE='P0404'; END IF;
    IF m.meeting_type='appointment' OR m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp()
    THEN RAISE EXCEPTION 'Invitations closed.' USING ERRCODE='P0409'; END IF;
    SELECT count(*) INTO v_count FROM public.meeting_participants
      WHERE meeting_id=p_meeting AND participant_status IN ('invited','accepted');
    IF v_count>=m.max_participants-1 THEN RAISE EXCEPTION 'Meeting capacity reached.' USING ERRCODE='P0409'; END IF;
    IF p_kind='email' THEN
        IF (SELECT count(*) FROM public.meeting_invitation_links
            WHERE meeting_id=p_meeting AND scope=s AND kind='email'
              AND revoked_at IS NULL AND redeemed_at IS NULL AND expires_at>clock_timestamp()) >= 25
        THEN RAISE EXCEPTION 'Too many active invitations.' USING ERRCODE='P0409'; END IF;
        -- Persistent provider-abuse ceilings, including suppressed requests.
        PERFORM public.meeting_invitation_limit(s,'email:global',date_trunc('hour',clock_timestamp()),60);
        PERFORM public.meeting_invitation_limit(s,'email:host:'||p_actor::TEXT,date_trunc('hour',clock_timestamp()),5);
        PERFORM public.meeting_invitation_limit(s,'email:recipient:'||p_recipient_digest,date_trunc('day',clock_timestamp()),3);
        -- Existing accounts keep their normal invitation privacy. Unknown addresses
        -- may receive a signup invitation. Never expose account existence to the host.
        v_deliver := NOT EXISTS (
            SELECT 1 FROM public.users u WHERE lower(btrim(u.email))=p_email
            AND NOT public.meeting_can_invite(p_actor,u.id)
        );
    ELSE
        PERFORM public.meeting_invitation_limit(s,'share:host:'||p_actor::TEXT,date_trunc('hour',clock_timestamp()),10);
        UPDATE public.meeting_invitation_links SET revoked_at=clock_timestamp()
        WHERE meeting_id=p_meeting AND scope=s AND kind='share' AND revoked_at IS NULL;
    END IF;
    v_expiry:=CASE WHEN p_kind='email' AND current_setting('tulinkup.meeting_notifications_enabled',true)='true' THEN m.ends_at ELSE LEAST(m.ends_at,clock_timestamp()+interval '7 days') END;
    INSERT INTO public.meeting_invitation_links(meeting_id,scope,kind,token_digest,recipient_digest,expires_at)
    VALUES(p_meeting,s,p_kind,p_token_digest,p_recipient_digest,v_expiry)
    RETURNING invitation_id INTO v_id;
    RETURN jsonb_build_object('invitationId',v_id,'expiresAt',v_expiry,'deliver',v_deliver);
END;
$$;


CREATE OR REPLACE FUNCTION public.meeting_respond(
    p_actor_id BIGINT,
    p_meeting_id UUID,
    p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_meeting public.meeting_meetings%ROWTYPE;
    v_status TEXT;
    v_new_status TEXT;
    v_event TEXT;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_meeting_id IS NULL
       OR p_action IS NULL
       OR p_action NOT IN ('accept', 'decline', 'leave')
    THEN
        RAISE EXCEPTION 'Invalid participant action.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    SELECT *
    INTO v_meeting
    FROM public.meeting_meetings
    WHERE meeting_id = p_meeting_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_meeting.host_id = p_actor_id
    THEN
        RAISE EXCEPTION 'Invitation not found.'
            USING ERRCODE = 'P0404';
    END IF;

    SELECT participant_status
    INTO v_status
    FROM public.meeting_participants
    WHERE meeting_id = p_meeting_id
      AND user_id = p_actor_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation not found.'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_meeting.status NOT IN ('scheduled','live')
       OR v_meeting.ends_at <= clock_timestamp()
    THEN
        RAISE EXCEPTION 'Meeting responses are closed.'
            USING ERRCODE = 'P0409';
    END IF;

    v_new_status := CASE p_action
        WHEN 'accept' THEN 'accepted'
        WHEN 'decline' THEN 'declined'
        WHEN 'leave' THEN 'left'
    END;

    v_event := CASE p_action
        WHEN 'accept' THEN 'participant_accepted'
        WHEN 'decline' THEN 'participant_declined'
        WHEN 'leave' THEN 'participant_left'
    END;

    IF p_action = 'accept' THEN

        IF NOT public.meeting_is_eligible_user(
            v_meeting.host_id
        )
        OR public.meeting_users_are_blocked(
            p_actor_id, v_meeting.host_id
        ) THEN
            RAISE EXCEPTION 'Invitation unavailable.'
                USING ERRCODE = 'P0404';
        END IF;

    END IF;

    IF v_status = v_new_status THEN
        RETURN jsonb_build_object(
            'meetingId', p_meeting_id,
            'userId', p_actor_id::TEXT,
            'participantStatus', v_status
        );
    END IF;

    IF (
        p_action IN ('accept', 'decline')
        AND v_status <> 'invited'
    )
    OR (
        p_action = 'leave'
        AND v_status <> 'accepted'
    ) THEN
        RAISE EXCEPTION 'Invalid participant status.'
            USING ERRCODE = 'P0409';
    END IF;

    UPDATE public.meeting_participants
    SET
        participant_status = v_new_status,
        responded_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE meeting_id = p_meeting_id
      AND user_id = p_actor_id;

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        p_meeting_id,
        p_actor_id,
        v_event
    );

    RETURN jsonb_build_object(
        'meetingId', p_meeting_id,
        'userId', p_actor_id::TEXT,
        'participantStatus', v_new_status
    );
END;
$function$;


COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE public.meeting_notification_jobs
    DROP CONSTRAINT meeting_notification_jobs_event_type_check,
    ADD CONSTRAINT meeting_notification_jobs_event_type_check CHECK(event_type IN (
      'meeting_scheduled','meeting_invitation','meeting_join_confirmed','meeting_changed',
      'meeting_reminder_60','meeting_reminder_15','email_invitation','email_reminder_15',
      'meeting_cancelled','email_cancelled'
    ));

-- Cancellation is committed atomically with its audit event; the existing
-- meeting_notify_change trigger continues delivering in-app notices.
-- The transaction-local compatibility flag prevents old deployments from
-- enqueuing cancellation events they cannot format yet.
CREATE FUNCTION public.meeting_notice_cancelled()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT; m public.meeting_meetings%ROWTYPE; u BIGINT; r RECORD; expiry TIMESTAMPTZ;
BEGIN
    IF current_setting('tulinkup.meeting_cancellation_notices_enabled',true) IS DISTINCT FROM 'true'
       OR current_setting('tulinkup.meeting_notifications_enabled',true) IS DISTINCT FROM 'true'
    THEN RETURN NEW; END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=NEW.meeting_id;
    IF NOT FOUND OR m.status<>'cancelled' OR m.cancelled_at IS NULL THEN RETURN NEW; END IF;
    s:=public.meeting_notice_scope(m.meeting_id);
    IF s IS NULL THEN RETURN NEW; END IF;
    expiry:=m.cancelled_at+interval '24 hours';
    -- Host and accepted attendees have a meeting relationship. A pending direct
    -- account invite is distinguished from an email-only invite (which can be
    -- revoked by its recipient and must follow the address-bound opt-out).
    FOR u IN
      SELECT user_id FROM (
        SELECT m.host_id AS user_id UNION
        SELECT p.user_id FROM public.meeting_participants p
        WHERE p.meeting_id=m.meeting_id AND
          (p.participant_status='accepted' OR (p.participant_status='invited'
            AND public.meeting_can_invite(m.host_id,p.user_id)
            AND EXISTS(SELECT 1 FROM public.meeting_notification_jobs j
              WHERE j.meeting_id=m.meeting_id AND j.scope=s AND j.recipient_user_id=p.user_id
                AND j.event_type='meeting_invitation')))
      ) recipients
    LOOP
      PERFORM public.meeting_queue_registered_notice(s,m.meeting_id,u,'meeting_cancelled',m.starts_at,expiry,false);
    END LOOP;
    -- Only an initially delivered (or currently in-flight) invitation can
    -- cause an external cancellation. A lease may finish after cancellation;
    -- delay that recipient's cancellation until the original lease resolves.
    -- One job per address digest, no token-bearing URL in the cancellation.
    FOR r IN
      SELECT DISTINCT ON(i.recipient_digest) i.invitation_id,i.recipient_digest,j.lease_until
      FROM public.meeting_invitation_links i
      JOIN public.meeting_notification_email_payloads ep USING(invitation_id)
      JOIN public.meeting_notification_jobs j ON j.invitation_id=i.invitation_id AND j.scope=s
        AND j.event_type='email_invitation' AND j.status IN ('sent','leased')
      WHERE i.meeting_id=m.meeting_id AND i.scope=s AND i.kind='email'
        AND i.revoked_at IS NULL AND i.redeemed_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs cj
          WHERE cj.meeting_id=m.meeting_id AND cj.scope=s AND cj.event_type='meeting_cancelled'
            AND cj.recipient_user_id=ep.registered_user_id)
      ORDER BY i.recipient_digest,(j.status='sent') DESC,i.created_at DESC,i.invitation_id
    LOOP
      IF public.meeting_queue_notice(s,m.meeting_id,NULL,r.invitation_id,'e:'||r.recipient_digest,'email_cancelled',m.starts_at,expiry) THEN
        IF r.lease_until IS NOT NULL THEN
          UPDATE public.meeting_notification_jobs SET next_attempt_at=GREATEST(next_attempt_at,r.lease_until)
          WHERE scope=s AND meeting_id=m.meeting_id AND event_type='email_cancelled' AND recipient_key='e:'||r.recipient_digest AND scheduled_at=m.starts_at;
        END IF;
      END IF;
    END LOOP;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.meeting_notice_cancelled() FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
CREATE TRIGGER meeting_notice_cancelled AFTER INSERT ON public.meeting_audit_events
FOR EACH ROW WHEN (NEW.event_type='meeting_cancelled') EXECUTE FUNCTION public.meeting_notice_cancelled();

-- The existing discovery worker keeps a revoked/redeemed invitation private;
-- a cancelled meeting may retain an encrypted address for its bounded,
-- outstanding cancellation notice only. No new reminders are discovered.
CREATE OR REPLACE FUNCTION public.meeting_discover_notices()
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
      AND (i.revoked_at IS NOT NULL OR i.redeemed_at IS NOT NULL OR i.expires_at<=n OR m.status IN ('cancelled','completed','expired','ending'))
      AND NOT (m.status='cancelled' AND i.revoked_at IS NULL AND i.redeemed_at IS NULL
        AND EXISTS(SELECT 1 FROM public.meeting_notification_jobs cj
          WHERE cj.invitation_id=i.invitation_id AND cj.scope=s AND cj.event_type='email_cancelled'
            AND cj.status IN ('pending','leased') AND cj.expires_at>n));
    RETURN jsonb_build_object('queued',total);
END;
$$;

CREATE OR REPLACE FUNCTION public.meeting_claim_notice()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope(); j public.meeting_notification_jobs%ROWTYPE; payload TEXT;
BEGIN
    UPDATE public.meeting_notification_jobs SET status='skipped',lease_id=NULL,lease_until=NULL,completed_at=clock_timestamp()
    WHERE scope=s AND status IN ('pending','leased') AND (expires_at<=clock_timestamp() OR (status='leased' AND lease_until<=clock_timestamp() AND attempts>=3));
    SELECT * INTO j FROM public.meeting_notification_jobs
    WHERE scope=s AND expires_at>clock_timestamp() AND attempts<3
      AND (event_type NOT IN ('meeting_cancelled','email_cancelled') OR
           current_setting('tulinkup.meeting_cancellation_notices_enabled',true)='true')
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

CREATE OR REPLACE FUNCTION public.meeting_authorize_notice(p_job UUID,p_lease UUID,p_email TEXT,p_token_digest TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE s TEXT:=public.meeting_invitation_scope(); j public.meeting_notification_jobs%ROWTYPE; m public.meeting_meetings%ROWTYPE;
        i public.meeting_invitation_links%ROWTYPE; u BIGINT; address TEXT; st TEXT;
BEGIN
    SELECT * INTO j FROM public.meeting_notification_jobs WHERE job_id=p_job AND scope=s AND status='leased' AND lease_id=p_lease AND lease_until>clock_timestamp();
    IF NOT FOUND OR j.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('deliver',false); END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=j.meeting_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('deliver',false); END IF;
    -- Cancellation notices are the only event types valid after a meeting is cancelled.
    IF j.event_type IN ('meeting_cancelled','email_cancelled') THEN
      IF current_setting('tulinkup.meeting_cancellation_notices_enabled',true) IS DISTINCT FROM 'true'
         OR m.status<>'cancelled' OR j.scheduled_at<>m.starts_at OR NOT public.meeting_is_eligible_user(m.host_id)
      THEN RETURN jsonb_build_object('deliver',false); END IF;
      IF j.event_type='meeting_cancelled' THEN
        u:=j.recipient_user_id;
        IF u IS NULL OR NOT public.meeting_can_access(u,m.meeting_id) THEN RETURN jsonb_build_object('deliver',false); END IF;
        IF u<>m.host_id THEN
          SELECT participant_status INTO st FROM public.meeting_participants WHERE meeting_id=m.meeting_id AND user_id=u;
          IF st IS DISTINCT FROM 'accepted' AND (st IS DISTINCT FROM 'invited' OR NOT public.meeting_can_invite(m.host_id,u)
             OR NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs dj WHERE dj.scope=s AND dj.meeting_id=m.meeting_id
                 AND dj.recipient_user_id=u AND dj.event_type='meeting_invitation'))
          THEN RETURN jsonb_build_object('deliver',false); END IF;
        END IF;
        SELECT lower(btrim(email)) INTO address FROM public.users WHERE id=u;
      ELSE
        SELECT * INTO i FROM public.meeting_invitation_links WHERE invitation_id=j.invitation_id AND scope=s AND meeting_id=m.meeting_id;
        IF NOT FOUND OR i.kind<>'email' OR i.revoked_at IS NOT NULL OR i.redeemed_at IS NOT NULL
           OR i.token_digest IS DISTINCT FROM p_token_digest OR p_email IS NULL
           OR NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs dj WHERE dj.scope=s AND dj.invitation_id=i.invitation_id
                            AND dj.event_type='email_invitation' AND dj.status='sent')
        THEN RETURN jsonb_build_object('deliver',false); END IF;
        SELECT id INTO u FROM public.users WHERE lower(btrim(email))=p_email ORDER BY id LIMIT 1;
        IF NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads ep WHERE ep.invitation_id=i.invitation_id
             AND (ep.registered_user_id IS NULL OR ep.registered_user_id=u))
        THEN RETURN jsonb_build_object('deliver',false); END IF;
        IF u IS NOT NULL THEN
          -- A registered cancellation for this address takes priority; do not
          -- send twice when someone registered or accepted after being emailed.
          IF EXISTS(SELECT 1 FROM public.meeting_notification_jobs cj WHERE cj.scope=s AND cj.meeting_id=m.meeting_id
             AND cj.recipient_user_id=u AND cj.event_type='meeting_cancelled')
             OR NOT public.meeting_can_invite(m.host_id,u)
          THEN RETURN jsonb_build_object('deliver',false); END IF;
          SELECT participant_status INTO st FROM public.meeting_participants WHERE meeting_id=m.meeting_id AND user_id=u;
          IF st IN ('declined','left','removed') THEN RETURN jsonb_build_object('deliver',false); END IF;
        END IF;
        address:=p_email;
      END IF;
      IF address IS NULL THEN RETURN jsonb_build_object('deliver',false); END IF;
      RETURN jsonb_build_object('deliver',true,'email',address,'startsAt',m.starts_at,'endsAt',m.ends_at,
        'meetingType',m.meeting_type,'meetingId',m.meeting_id,'eventType',j.event_type);
    END IF;
    IF m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp()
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

COMMIT;

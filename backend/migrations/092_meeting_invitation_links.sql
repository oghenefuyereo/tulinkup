BEGIN;
SET LOCAL lock_timeout = '5s';

-- Only opaque token digests and keyed recipient digests are retained.
CREATE TABLE public.meeting_invitation_links (
    invitation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    meeting_id UUID NOT NULL REFERENCES public.meeting_meetings(meeting_id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK (length(scope) BETWEEN 1 AND 255),
    kind TEXT NOT NULL CHECK (kind IN ('share','email')),
    token_digest TEXT NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
    recipient_digest TEXT CHECK (recipient_digest ~ '^[a-f0-9]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    redeemed_by BIGINT REFERENCES public.users(id) ON DELETE RESTRICT,
    redeemed_at TIMESTAMPTZ,
    CHECK (expires_at > created_at),
    CHECK ((kind = 'email') = (recipient_digest IS NOT NULL)),
    CHECK ((redeemed_by IS NULL) = (redeemed_at IS NULL)),
    CHECK (kind = 'email' OR redeemed_by IS NULL)
);
CREATE INDEX meeting_invitation_links_meeting_idx
    ON public.meeting_invitation_links(meeting_id,scope,created_at DESC);
CREATE TABLE public.meeting_invitation_limits (
    scope TEXT NOT NULL,
    bucket TEXT NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    request_count INTEGER NOT NULL CHECK (request_count > 0),
    PRIMARY KEY(scope,bucket)
);
ALTER TABLE public.meeting_invitation_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_invitation_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meeting_invitation_links,public.meeting_invitation_limits
FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.meeting_invitation_scope()
RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s TEXT := current_setting('tulinkup.meeting_notification_scope',true);
BEGIN
    IF s IS NULL OR length(s) NOT BETWEEN 1 AND 255 THEN
        RAISE EXCEPTION 'Invitation scope unavailable.' USING ERRCODE='42501';
    END IF;
    RETURN s;
END;
$$;

CREATE FUNCTION public.meeting_invitation_limit(p_scope TEXT,p_bucket TEXT,p_window TIMESTAMPTZ,p_limit INTEGER)
RETURNS VOID LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO public.meeting_invitation_limits AS l(scope,bucket,window_start,request_count)
    VALUES(p_scope,p_bucket,p_window,1)
    ON CONFLICT(scope,bucket) DO UPDATE
    SET window_start=GREATEST(l.window_start,EXCLUDED.window_start),
        request_count=CASE WHEN l.window_start < EXCLUDED.window_start THEN 1 ELSE l.request_count+1 END
    WHERE l.window_start < EXCLUDED.window_start OR l.request_count < p_limit;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation limit reached.' USING ERRCODE='P0429';
    END IF;
END;
$$;

-- Used inside the same trusted backend transaction as redemption.
CREATE FUNCTION public.meeting_invitation_actor_address(p_actor BIGINT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    RETURN (SELECT jsonb_build_object('email',lower(btrim(email))) FROM public.users WHERE id=p_actor);
END;
$$;

CREATE FUNCTION public.meeting_create_invitation_link(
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
    v_expiry:=LEAST(m.ends_at,clock_timestamp()+interval '7 days');
    INSERT INTO public.meeting_invitation_links(meeting_id,scope,kind,token_digest,recipient_digest,expires_at)
    VALUES(p_meeting,s,p_kind,p_token_digest,p_recipient_digest,v_expiry)
    RETURNING invitation_id INTO v_id;
    RETURN jsonb_build_object('invitationId',v_id,'expiresAt',v_expiry,'deliver',v_deliver);
END;
$$;

CREATE FUNCTION public.meeting_list_invitation_links(p_actor BIGINT,p_meeting UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s TEXT := public.meeting_invitation_scope();
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_check_rate(p_actor,'read');
    IF NOT public.meeting_is_host(p_actor,p_meeting) THEN
        RAISE EXCEPTION 'Meeting not found.' USING ERRCODE='P0404';
    END IF;
    RETURN jsonb_build_object('invitations',COALESCE((
        SELECT jsonb_agg(jsonb_build_object('invitationId',i.invitation_id,'kind',i.kind,
            'createdAt',i.created_at,'expiresAt',i.expires_at,'revokedAt',i.revoked_at,'redeemedAt',i.redeemed_at)
            ORDER BY i.created_at DESC,i.invitation_id)
        FROM (SELECT * FROM public.meeting_invitation_links WHERE meeting_id=p_meeting AND scope=s
              ORDER BY (revoked_at IS NULL AND expires_at>clock_timestamp() AND redeemed_at IS NULL) DESC,
                created_at DESC,invitation_id LIMIT 50) i
    ),'[]'::JSONB));
END;
$$;

CREATE FUNCTION public.meeting_revoke_invitation_link(p_actor BIGINT,p_meeting UUID,p_invitation UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s TEXT := public.meeting_invitation_scope();
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_check_rate(p_actor,'invite');
    -- Consistent lock order: meeting first, then invitation.
    PERFORM 1 FROM public.meeting_meetings WHERE meeting_id=p_meeting AND host_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Meeting not found.' USING ERRCODE='P0404'; END IF;
    UPDATE public.meeting_invitation_links SET revoked_at=COALESCE(revoked_at,clock_timestamp())
    WHERE invitation_id=p_invitation AND meeting_id=p_meeting AND scope=s;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0404'; END IF;
    RETURN jsonb_build_object('invitationId',p_invitation);
END;
$$;

CREATE FUNCTION public.meeting_redeem_invitation_link(p_actor BIGINT,p_token_digest TEXT,p_recipient_digest TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    s TEXT := public.meeting_invitation_scope();
    m public.meeting_meetings%ROWTYPE;
    i public.meeting_invitation_links%ROWTYPE;
    v_meeting UUID;
    v_status TEXT;
    v_count INTEGER;
BEGIN
    PERFORM public.meeting_require_actor(p_actor);
    PERFORM public.meeting_check_rate(p_actor,'invite');
    IF p_token_digest IS NULL OR p_token_digest !~ '^[a-f0-9]{64}$'
    THEN RAISE EXCEPTION 'Invalid invitation.' USING ERRCODE='22023'; END IF;
    SELECT meeting_id INTO v_meeting FROM public.meeting_invitation_links WHERE token_digest=p_token_digest AND scope=s;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0404'; END IF;
    SELECT * INTO m FROM public.meeting_meetings WHERE meeting_id=v_meeting FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0404'; END IF;
    SELECT * INTO i FROM public.meeting_invitation_links WHERE token_digest=p_token_digest AND scope=s FOR UPDATE;
    IF NOT FOUND OR i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp()
       OR m.meeting_type='appointment' OR m.status NOT IN ('scheduled','live') OR m.ends_at<=clock_timestamp()
       OR NOT public.meeting_is_eligible_user(m.host_id)
       OR public.meeting_users_are_blocked(p_actor,m.host_id)
       OR (i.kind='email' AND (i.recipient_digest IS DISTINCT FROM p_recipient_digest
           OR (i.redeemed_by IS NOT NULL AND i.redeemed_by<>p_actor)))
    THEN RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0404'; END IF;
    IF m.host_id=p_actor THEN
        IF i.kind='share' THEN RETURN jsonb_build_object('meetingId',v_meeting); END IF;
        RAISE EXCEPTION 'Invitation not found.' USING ERRCODE='P0404';
    END IF;
    SELECT participant_status INTO v_status FROM public.meeting_participants
      WHERE meeting_id=v_meeting AND user_id=p_actor;
    IF v_status IN ('declined','removed','left')
    THEN RAISE EXCEPTION 'Invitation is no longer available.' USING ERRCODE='P0409'; END IF;
    IF v_status IS NULL THEN
        SELECT count(*) INTO v_count FROM public.meeting_participants
          WHERE meeting_id=v_meeting AND participant_status IN ('invited','accepted');
        IF v_count>=m.max_participants-1 THEN RAISE EXCEPTION 'Meeting capacity reached.' USING ERRCODE='P0409'; END IF;
        -- The existing scheduling trigger enforces conflicts and the existing
        -- notification trigger informs the host, even for direct acceptance.
        INSERT INTO public.meeting_participants(meeting_id,user_id,participant_status,responded_at)
        VALUES(v_meeting,p_actor,'accepted',clock_timestamp());
        INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type)
        VALUES(v_meeting,m.host_id,'participant_invited');
    ELSIF v_status='invited' THEN
        UPDATE public.meeting_participants SET participant_status='accepted',responded_at=clock_timestamp(),
          updated_at=clock_timestamp() WHERE meeting_id=v_meeting AND user_id=p_actor;
    END IF;
    IF v_status IS DISTINCT FROM 'accepted' THEN
        INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type)
        VALUES(v_meeting,p_actor,'participant_accepted');
    END IF;
    IF i.kind='email' AND i.redeemed_at IS NULL THEN
        UPDATE public.meeting_invitation_links SET redeemed_by=p_actor,redeemed_at=clock_timestamp()
        WHERE invitation_id=i.invitation_id;
    END IF;
    RETURN jsonb_build_object('meetingId',v_meeting);
END;
$$;

REVOKE ALL ON FUNCTION public.meeting_invitation_scope(),
    public.meeting_invitation_limit(TEXT,TEXT,TIMESTAMPTZ,INTEGER),
    public.meeting_invitation_actor_address(BIGINT),
    public.meeting_create_invitation_link(BIGINT,UUID,TEXT,TEXT,TEXT,TEXT),
    public.meeting_list_invitation_links(BIGINT,UUID),
    public.meeting_revoke_invitation_link(BIGINT,UUID,UUID),
    public.meeting_redeem_invitation_link(BIGINT,TEXT,TEXT)
FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.meeting_invitation_actor_address(BIGINT),
    public.meeting_create_invitation_link(BIGINT,UUID,TEXT,TEXT,TEXT,TEXT),
    public.meeting_list_invitation_links(BIGINT,UUID),
    public.meeting_revoke_invitation_link(BIGINT,UUID,UUID),
    public.meeting_redeem_invitation_link(BIGINT,TEXT,TEXT)
TO tulinkup_backend;
COMMIT;

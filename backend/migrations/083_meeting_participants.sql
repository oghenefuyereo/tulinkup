BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. CHECK INVITATION PERMISSIONS
-- =====================================================

CREATE FUNCTION public.meeting_can_invite(
    p_actor_id BIGINT,
    p_target_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        p_actor_id IS DISTINCT FROM p_target_id
        AND public.meeting_is_eligible_user(p_actor_id)
        AND public.meeting_is_eligible_user(p_target_id)
        AND NOT public.meeting_users_are_blocked(
            p_actor_id, p_target_id
        )
        AND CASE COALESCE(
            (
                SELECT mp.invitation_policy
                FROM public.meeting_preferences mp
                WHERE mp.user_id = p_target_id
            ),
            'connections'
        )
            WHEN 'everyone' THEN TRUE
            WHEN 'nobody' THEN FALSE
            WHEN 'connections' THEN EXISTS (
                SELECT 1
                FROM public.student_follow_requests f
                WHERE f.status = 'accepted'
                  AND (
                      (
                          f.follower_id = p_actor_id
                          AND f.followed_id = p_target_id
                      )
                      OR
                      (
                          f.follower_id = p_target_id
                          AND f.followed_id = p_actor_id
                      )
                  )
            )
            ELSE FALSE
        END;
$function$;

-- =====================================================
-- 2. INVITE A PARTICIPANT
-- =====================================================

CREATE FUNCTION public.meeting_invite(
    p_actor_id BIGINT,
    p_meeting_id UUID,
    p_target_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_meeting public.meeting_meetings%ROWTYPE;
    v_status TEXT;
    v_count INTEGER;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_target_id IS NULL
       OR p_target_id <= 0
       OR p_target_id = p_actor_id
       OR p_meeting_id IS NULL
    THEN
        RAISE EXCEPTION 'Invalid invitation.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'invite'
    );

    SELECT *
    INTO v_meeting
    FROM public.meeting_meetings
    WHERE meeting_id = p_meeting_id
      AND host_id = p_actor_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_meeting.status <> 'scheduled'
       OR v_meeting.ends_at <= clock_timestamp()
    THEN
        RAISE EXCEPTION 'Meeting invitations are closed.'
            USING ERRCODE = 'P0409';
    END IF;

    IF NOT public.meeting_can_invite(
        p_actor_id, p_target_id
    ) THEN
        RAISE EXCEPTION 'Invitation unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    SELECT participant_status
    INTO v_status
    FROM public.meeting_participants
    WHERE meeting_id = p_meeting_id
      AND user_id = p_target_id;

    -- Duplicate invitations are idempotent.

    IF v_status IN ('invited', 'accepted') THEN
        RETURN jsonb_build_object(
            'meetingId', p_meeting_id,
            'userId', p_target_id::TEXT,
            'participantStatus', v_status
        );
    END IF;

    -- Respect participants who previously declined or left.

    IF v_status IN ('declined', 'left', 'removed') THEN
        RAISE EXCEPTION 'Participant cannot be reinvited.'
            USING ERRCODE = 'P0409';
    END IF;

    -- The host occupies one participant position.
    -- Pending invitations also reserve positions.

    SELECT COUNT(*)
    INTO v_count
    FROM public.meeting_participants
    WHERE meeting_id = p_meeting_id
      AND participant_status IN ('invited', 'accepted');

    IF v_count >= v_meeting.max_participants - 1 THEN
        RAISE EXCEPTION 'Meeting capacity reached.'
            USING ERRCODE = 'P0409';
    END IF;

    INSERT INTO public.meeting_participants (
        meeting_id,
        user_id,
        participant_status
    )
    VALUES (
        p_meeting_id,
        p_target_id,
        'invited'
    );

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        p_meeting_id,
        p_actor_id,
        'participant_invited'
    );

    RETURN jsonb_build_object(
        'meetingId', p_meeting_id,
        'userId', p_target_id::TEXT,
        'participantStatus', 'invited'
    );
END;
$function$;

-- =====================================================
-- 3. ACCEPT, DECLINE OR LEAVE A MEETING
-- =====================================================

CREATE FUNCTION public.meeting_respond(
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

    IF v_meeting.status <> 'scheduled'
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

-- =====================================================
-- 4. HOST REMOVES A PARTICIPANT
-- =====================================================

CREATE FUNCTION public.meeting_remove_participant(
    p_actor_id BIGINT,
    p_meeting_id UUID,
    p_target_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_meeting public.meeting_meetings%ROWTYPE;
    v_status TEXT;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_meeting_id IS NULL
       OR p_target_id IS NULL
       OR p_target_id <= 0
       OR p_target_id = p_actor_id
    THEN
        RAISE EXCEPTION 'Invalid participant.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    SELECT *
    INTO v_meeting
    FROM public.meeting_meetings
    WHERE meeting_id = p_meeting_id
      AND host_id = p_actor_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_meeting.status <> 'scheduled'
       OR v_meeting.ends_at <= clock_timestamp()
    THEN
        RAISE EXCEPTION 'Participant changes are closed.'
            USING ERRCODE = 'P0409';
    END IF;

    SELECT participant_status
    INTO v_status
    FROM public.meeting_participants
    WHERE meeting_id = p_meeting_id
      AND user_id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Participant not found.'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_status = 'removed' THEN
        RETURN jsonb_build_object(
            'meetingId', p_meeting_id,
            'userId', p_target_id::TEXT,
            'participantStatus', 'removed'
        );
    END IF;

    IF v_status NOT IN ('invited', 'accepted') THEN
        RAISE EXCEPTION 'Participant is not active.'
            USING ERRCODE = 'P0409';
    END IF;

    UPDATE public.meeting_participants
    SET
        participant_status = 'removed',
        responded_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE meeting_id = p_meeting_id
      AND user_id = p_target_id;

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        p_meeting_id,
        p_actor_id,
        'participant_removed'
    );

    RETURN jsonb_build_object(
        'meetingId', p_meeting_id,
        'userId', p_target_id::TEXT,
        'participantStatus', 'removed'
    );
END;
$function$;

-- =====================================================
-- 5. HOST PARTICIPANT LIST
-- =====================================================

CREATE FUNCTION public.meeting_list_participants(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    IF NOT public.meeting_is_host(
        p_actor_id, p_meeting_id
    ) THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    SELECT jsonb_build_object(
        'meetingId', p_meeting_id,
        'participants',
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'userId', p.user_id::TEXT,
                    'displayName',
                    COALESCE(
                        NULLIF(
                            btrim(
                                CASE WHEN u.role = 'tutor'
                                    THEN tp.display_name
                                    ELSE sp.display_name
                                END
                            ),
                            ''
                        ),
                        u.full_name
                    ),
                    'role', u.role,
                    'participantStatus',
                        p.participant_status,
                    'invitedAt', p.invited_at,
                    'respondedAt', p.responded_at
                )
                ORDER BY p.invited_at, p.user_id
            ),
            '[]'::JSONB
        )
    )
    INTO v_result
    FROM public.meeting_participants p
    JOIN public.users u
      ON u.id = p.user_id
    LEFT JOIN public.student_profiles sp
      ON sp.user_id = u.id
    LEFT JOIN public.tutor_profiles tp
      ON tp.user_id = u.id
    WHERE p.meeting_id = p_meeting_id
      AND public.meeting_is_eligible_user(p.user_id)
      AND NOT public.meeting_users_are_blocked(
          p_actor_id, p.user_id
      );

    RETURN v_result;
END;
$function$;

-- =====================================================
-- 6. PERSONAL INVITATION STATUS
-- =====================================================

CREATE FUNCTION public.meeting_participant_status(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_status TEXT;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    IF NOT public.meeting_can_access(
        p_actor_id, p_meeting_id
    ) THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    IF public.meeting_is_host(
        p_actor_id, p_meeting_id
    ) THEN
        v_status := 'host';
    ELSE
        SELECT participant_status
        INTO v_status
        FROM public.meeting_participants
        WHERE meeting_id = p_meeting_id
          AND user_id = p_actor_id;
    END IF;

    RETURN jsonb_build_object(
        'meetingId', p_meeting_id,
        'userId', p_actor_id::TEXT,
        'participantStatus', v_status
    );
END;
$function$;

-- =====================================================
-- 7. RESTRICT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_can_invite(BIGINT, BIGINT),
    public.meeting_invite(BIGINT, UUID, BIGINT),
    public.meeting_respond(BIGINT, UUID, TEXT),
    public.meeting_remove_participant(
        BIGINT, UUID, BIGINT
    ),
    public.meeting_list_participants(BIGINT, UUID),
    public.meeting_participant_status(BIGINT, UUID)
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_invite(BIGINT, UUID, BIGINT),
    public.meeting_respond(BIGINT, UUID, TEXT),
    public.meeting_remove_participant(
        BIGINT, UUID, BIGINT
    ),
    public.meeting_list_participants(BIGINT, UUID),
    public.meeting_participant_status(BIGINT, UUID)
TO tulinkup_backend;

COMMIT;

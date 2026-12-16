BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. REQUIRE AN ELIGIBLE MEETING ACCOUNT
-- =====================================================

CREATE FUNCTION public.meeting_require_actor(
    p_actor_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    IF p_actor_id IS NULL OR p_actor_id <= 0 THEN
        RAISE EXCEPTION 'Invalid meeting account.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM u.id
    FROM public.users u
    WHERE u.id = p_actor_id
      AND u.role IN ('student', 'tutor')
      AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Meeting access unavailable.'
            USING ERRCODE = '42501';
    END IF;
END;
$function$;

-- =====================================================
-- 2. CHECK BLOCKING RESTRICTIONS
-- =====================================================

CREATE FUNCTION public.meeting_users_are_blocked(
    p_first_id BIGINT,
    p_second_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_blocks b
        WHERE (
            b.blocker_id = p_first_id
            AND b.blocked_id = p_second_id
        )
        OR (
            b.blocker_id = p_second_id
            AND b.blocked_id = p_first_id
        )
    );
$function$;

-- =====================================================
-- 3. CHECK MEETING ACCESS
-- =====================================================

CREATE FUNCTION public.meeting_can_access(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        public.meeting_is_eligible_user(p_actor_id)
        AND EXISTS (
            SELECT 1
            FROM public.meeting_meetings m
            WHERE m.meeting_id = p_meeting_id
              AND (
                  m.host_id = p_actor_id
                  OR (
                      public.meeting_is_eligible_user(m.host_id)
                      AND NOT public.meeting_users_are_blocked(
                          p_actor_id,
                          m.host_id
                      )
                      AND EXISTS (
                          SELECT 1
                          FROM public.meeting_participants p
                          WHERE p.meeting_id = m.meeting_id
                            AND p.user_id = p_actor_id
                            AND p.participant_status IN (
                                'invited',
                                'accepted'
                            )
                      )
                  )
              )
        );
$function$;

-- =====================================================
-- 4. CHECK HOST AUTHORITY
-- =====================================================

CREATE FUNCTION public.meeting_is_host(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        public.meeting_is_eligible_user(p_actor_id)
        AND EXISTS (
            SELECT 1
            FROM public.meeting_meetings m
            WHERE m.meeting_id = p_meeting_id
              AND m.host_id = p_actor_id
        );
$function$;

-- =====================================================
-- 5. MEETING RATE LIMITS
-- =====================================================

CREATE FUNCTION public.meeting_check_rate(
    p_actor_id BIGINT,
    p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_limit INTEGER;
    v_window TIMESTAMPTZ;
    v_count INTEGER;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    v_limit := CASE p_action
        WHEN 'read' THEN 60
        WHEN 'create' THEN 5
        WHEN 'update' THEN 20
        WHEN 'invite' THEN 20
        WHEN 'join' THEN 10
        WHEN 'book' THEN 5
        ELSE NULL
    END;

    IF v_limit IS NULL THEN
        RAISE EXCEPTION 'Invalid meeting action.'
            USING ERRCODE = '22023';
    END IF;

    v_window := date_trunc(
        'minute',
        clock_timestamp()
    );

    INSERT INTO public.meeting_rate_limits AS r (
        user_id,
        action,
        window_start,
        request_count
    )
    VALUES (
        p_actor_id,
        p_action,
        v_window,
        1
    )
    ON CONFLICT (user_id, action)
    DO UPDATE SET
        window_start = GREATEST(
            r.window_start,
            EXCLUDED.window_start
        ),
        request_count = CASE
            WHEN r.window_start < EXCLUDED.window_start
                THEN 1
            ELSE r.request_count + 1
        END
    WHERE
        r.window_start < EXCLUDED.window_start
        OR r.request_count < v_limit
    RETURNING request_count INTO v_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Meeting rate limit reached.'
            USING ERRCODE = 'P0429';
    END IF;
END;
$function$;

-- =====================================================
-- 6. RESTRICT INTERNAL FUNCTION ACCESS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_require_actor(BIGINT),
    public.meeting_users_are_blocked(BIGINT, BIGINT),
    public.meeting_can_access(BIGINT, UUID),
    public.meeting_is_host(BIGINT, UUID),
    public.meeting_check_rate(BIGINT, TEXT)
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

COMMIT;

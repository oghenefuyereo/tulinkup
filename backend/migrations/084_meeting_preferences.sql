BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. VALIDATE TIME ZONE
-- =====================================================

CREATE FUNCTION public.meeting_valid_time_zone(
    p_time_zone TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        p_time_zone IS NOT NULL
        AND char_length(p_time_zone) BETWEEN 1 AND 100
        AND EXISTS (
            SELECT 1
            FROM pg_catalog.pg_timezone_names tz
            WHERE tz.name = p_time_zone
              AND (
                  tz.name = 'UTC'
                  OR (
                      position('/' IN tz.name) > 0
                      AND tz.name NOT LIKE 'posix/%'
                      AND tz.name NOT LIKE 'right/%'
                  )
              )
        );
$function$;

-- =====================================================
-- 2. INTERNAL PREFERENCE RECORD
-- =====================================================

CREATE FUNCTION public.meeting_preference_record(
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT jsonb_build_object(
        'userId', p_actor_id::TEXT,
        'appointmentsEnabled',
            COALESCE(mp.appointments_enabled, FALSE),
        'invitationPolicy',
            COALESCE(mp.invitation_policy, 'connections'),
        'timeZone',
            COALESCE(mp.time_zone, 'UTC'),
        'updatedAt', mp.updated_at
    )
    FROM public.users u
    LEFT JOIN public.meeting_preferences mp
      ON mp.user_id = u.id
    WHERE u.id = p_actor_id
      AND public.meeting_is_eligible_user(u.id);
$function$;

-- =====================================================
-- 3. GET PERSONAL MEETING PREFERENCES
-- =====================================================

CREATE FUNCTION public.meeting_get_preferences(
    p_actor_id BIGINT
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

    v_result := public.meeting_preference_record(
        p_actor_id
    );

    IF v_result IS NULL THEN
        RAISE EXCEPTION 'Preferences unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN v_result;
END;
$function$;

-- =====================================================
-- 4. UPDATE PERSONAL MEETING PREFERENCES
-- =====================================================

CREATE FUNCTION public.meeting_set_preferences(
    p_actor_id BIGINT,
    p_appointments_enabled BOOLEAN,
    p_invitation_policy TEXT,
    p_time_zone TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_appointments_enabled IS NULL
       OR p_invitation_policy IS NULL
       OR p_invitation_policy NOT IN (
           'everyone',
           'connections',
           'nobody'
       )
       OR NOT public.meeting_valid_time_zone(
           p_time_zone
       )
    THEN
        RAISE EXCEPTION 'Invalid meeting preferences.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    INSERT INTO public.meeting_preferences AS mp (
        user_id,
        appointments_enabled,
        invitation_policy,
        time_zone
    )
    VALUES (
        p_actor_id,
        p_appointments_enabled,
        p_invitation_policy,
        p_time_zone
    )
    ON CONFLICT (user_id)
    DO UPDATE SET
        appointments_enabled =
            EXCLUDED.appointments_enabled,
        invitation_policy =
            EXCLUDED.invitation_policy,
        time_zone =
            EXCLUDED.time_zone,
        updated_at =
            clock_timestamp()
    WHERE (
        mp.appointments_enabled,
        mp.invitation_policy,
        mp.time_zone
    ) IS DISTINCT FROM (
        EXCLUDED.appointments_enabled,
        EXCLUDED.invitation_policy,
        EXCLUDED.time_zone
    );

    RETURN public.meeting_preference_record(
        p_actor_id
    );
END;
$function$;

-- =====================================================
-- 5. RESTRICT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_valid_time_zone(TEXT),
    public.meeting_preference_record(BIGINT),
    public.meeting_get_preferences(BIGINT),
    public.meeting_set_preferences(
        BIGINT, BOOLEAN, TEXT, TEXT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_get_preferences(BIGINT),
    public.meeting_set_preferences(
        BIGINT, BOOLEAN, TEXT, TEXT
    )
TO tulinkup_backend;

COMMIT;

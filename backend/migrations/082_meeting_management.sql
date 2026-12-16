BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. FORMAT MEETING INFORMATION
-- =====================================================

CREATE FUNCTION public.meeting_public_record(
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
    WHERE m.meeting_id = p_meeting_id
      AND public.meeting_can_access(
          p_actor_id, p_meeting_id
      );
$function$;

-- =====================================================
-- 2. CREATE A MEETING
-- =====================================================

CREATE FUNCTION public.meeting_create(
    p_actor_id BIGINT,
    p_title TEXT,
    p_description TEXT,
    p_meeting_type TEXT,
    p_meeting_mode TEXT,
    p_starts_at TIMESTAMPTZ,
    p_duration_minutes INTEGER,
    p_max_participants INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_meeting_id UUID;
    v_starts_at TIMESTAMPTZ;
    v_ends_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_title IS NULL
       OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 150
       OR p_description IS NULL
       OR char_length(p_description) > 2000
       OR p_meeting_type IS NULL
       OR p_meeting_type NOT IN ('instant', 'scheduled')
       OR p_meeting_mode IS NULL
       OR p_meeting_mode NOT IN ('one_on_one', 'group')
       OR p_duration_minutes IS NULL
       OR p_duration_minutes NOT BETWEEN 15 AND 120
       OR p_max_participants IS NULL
       OR (
           p_meeting_mode = 'one_on_one'
           AND p_max_participants <> 2
       )
       OR (
           p_meeting_mode = 'group'
           AND p_max_participants NOT BETWEEN 3 AND 25
       )
    THEN
        RAISE EXCEPTION 'Invalid meeting information.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'create'
    );

    -- Serialize meeting creation for the same host.

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'meeting-host:' || p_actor_id::TEXT,
            0
        )
    );

    v_now := clock_timestamp();

    IF p_meeting_type = 'instant' THEN

        IF p_starts_at IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid instant meeting time.'
                USING ERRCODE = '22023';
        END IF;

        v_starts_at := v_now;

    ELSE

        IF p_starts_at IS NULL
           OR NOT isfinite(p_starts_at)
           OR p_starts_at <= v_now
           OR p_starts_at > v_now + INTERVAL '365 days'
        THEN
            RAISE EXCEPTION 'Invalid scheduled meeting time.'
                USING ERRCODE = '22023';
        END IF;

        v_starts_at := p_starts_at;

    END IF;

    v_ends_at := v_starts_at
        + make_interval(mins => p_duration_minutes);

    -- Prevent overlapping meetings owned by this host.
    -- Cross-platform conflicts will be added separately.

    IF EXISTS (
        SELECT 1
        FROM public.meeting_meetings m
        WHERE m.host_id = p_actor_id
          AND m.status IN ('scheduled', 'live', 'ending')
          AND m.starts_at < v_ends_at
          AND m.ends_at > v_starts_at
    ) THEN
        RAISE EXCEPTION 'Meeting time is already reserved.'
            USING ERRCODE = 'P0409';
    END IF;

    INSERT INTO public.meeting_meetings (
        host_id,
        title,
        description,
        meeting_type,
        meeting_mode,
        status,
        starts_at,
        ends_at,
        max_participants
    )
    VALUES (
        p_actor_id,
        btrim(p_title),
        btrim(p_description),
        p_meeting_type,
        p_meeting_mode,
        'scheduled',
        v_starts_at,
        v_ends_at,
        p_max_participants
    )
    RETURNING meeting_id INTO v_meeting_id;

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        v_meeting_id,
        p_actor_id,
        'meeting_created'
    );

    RETURN public.meeting_public_record(
        v_meeting_id, p_actor_id
    );
END;
$function$;

-- =====================================================
-- 3. GET MEETING DETAILS
-- =====================================================

CREATE FUNCTION public.meeting_get(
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

    v_result := public.meeting_public_record(
        p_meeting_id, p_actor_id
    );

    IF v_result IS NULL THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN v_result;
END;
$function$;

-- =====================================================
-- 4. UPDATE MEETING DETAILS
-- =====================================================

CREATE FUNCTION public.meeting_update(
    p_actor_id BIGINT,
    p_meeting_id UUID,
    p_title TEXT,
    p_description TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_title IS NULL
       OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 150
       OR p_description IS NULL
       OR char_length(p_description) > 2000
    THEN
        RAISE EXCEPTION 'Invalid meeting information.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    IF NOT public.meeting_is_host(
        p_actor_id, p_meeting_id
    ) THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    UPDATE public.meeting_meetings
    SET
        title = btrim(p_title),
        description = btrim(p_description),
        updated_at = clock_timestamp()
    WHERE meeting_id = p_meeting_id
      AND host_id = p_actor_id
      AND status = 'scheduled'
      AND ends_at > clock_timestamp();

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Meeting cannot be updated.'
            USING ERRCODE = 'P0409';
    END IF;

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        p_meeting_id,
        p_actor_id,
        'meeting_updated'
    );

    RETURN public.meeting_public_record(
        p_meeting_id, p_actor_id
    );
END;
$function$;

-- =====================================================
-- 5. CANCEL A SCHEDULED MEETING
-- =====================================================

CREATE FUNCTION public.meeting_cancel(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    IF NOT public.meeting_is_host(
        p_actor_id, p_meeting_id
    ) THEN
        RAISE EXCEPTION 'Meeting not found.'
            USING ERRCODE = 'P0404';
    END IF;

    UPDATE public.meeting_meetings
    SET
        status = 'cancelled',
        cancelled_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE meeting_id = p_meeting_id
      AND host_id = p_actor_id
      AND status = 'scheduled';

    IF NOT FOUND THEN

        IF EXISTS (
            SELECT 1
            FROM public.meeting_meetings
            WHERE meeting_id = p_meeting_id
              AND host_id = p_actor_id
              AND status = 'cancelled'
        ) THEN
            RETURN public.meeting_public_record(
                p_meeting_id, p_actor_id
            );
        END IF;

        RAISE EXCEPTION 'Meeting cannot be cancelled.'
            USING ERRCODE = 'P0409';

    END IF;

    INSERT INTO public.meeting_audit_events (
        meeting_id,
        actor_id,
        event_type
    )
    VALUES (
        p_meeting_id,
        p_actor_id,
        'meeting_cancelled'
    );

    RETURN public.meeting_public_record(
        p_meeting_id, p_actor_id
    );
END;
$function$;

-- =====================================================
-- 6. LIST PERSONAL MEETINGS
-- =====================================================

CREATE FUNCTION public.meeting_list(
    p_actor_id BIGINT,
    p_filter TEXT DEFAULT 'upcoming',
    p_limit INTEGER DEFAULT 20,
    p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_result JSONB;
    v_now TIMESTAMPTZ;
BEGIN
    PERFORM public.meeting_require_actor(p_actor_id);

    IF p_filter IS NULL
       OR p_filter NOT IN ('upcoming', 'history', 'all')
       OR p_limit IS NULL
       OR p_limit NOT BETWEEN 1 AND 50
       OR p_offset IS NULL
       OR p_offset NOT BETWEEN 0 AND 10000
    THEN
        RAISE EXCEPTION 'Invalid meeting filters.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    v_now := clock_timestamp();

    WITH candidates AS (
        SELECT
            m.meeting_id,
            m.starts_at
        FROM public.meeting_meetings m
        WHERE (
            m.host_id = p_actor_id
            OR EXISTS (
                SELECT 1
                FROM public.meeting_participants p
                WHERE p.meeting_id = m.meeting_id
                  AND p.user_id = p_actor_id
                  AND p.participant_status IN (
                      'invited', 'accepted'
                  )
            )
        )
        AND public.meeting_can_access(
            p_actor_id, m.meeting_id
        )
        AND (
            p_filter = 'all'
            OR (
                p_filter = 'upcoming'
                AND m.status IN (
                    'scheduled', 'live', 'ending'
                )
                AND m.ends_at > v_now
            )
            OR (
                p_filter = 'history'
                AND (
                    m.status IN (
                        'completed', 'cancelled', 'expired'
                    )
                    OR m.ends_at <= v_now
                )
            )
        )
        ORDER BY
            CASE WHEN p_filter = 'upcoming'
                THEN m.starts_at END ASC,
            CASE WHEN p_filter <> 'upcoming'
                THEN m.starts_at END DESC,
            m.meeting_id
        LIMIT p_limit + 1
        OFFSET p_offset
    ),
    numbered AS (
        SELECT *,
            row_number() OVER (
                ORDER BY
                    CASE WHEN p_filter = 'upcoming'
                        THEN starts_at END ASC,
                    CASE WHEN p_filter <> 'upcoming'
                        THEN starts_at END DESC,
                    meeting_id
            ) AS position
        FROM candidates
    )
    SELECT jsonb_build_object(
        'meetings',
        COALESCE(
            jsonb_agg(
                public.meeting_public_record(
                    meeting_id, p_actor_id
                )
                ORDER BY position
            ) FILTER (WHERE position <= p_limit),
            '[]'::JSONB
        ),
        'hasMore', COUNT(*) > p_limit,
        'nextOffset',
        CASE WHEN COUNT(*) > p_limit
            THEN p_offset + p_limit
            ELSE NULL
        END
    )
    INTO v_result
    FROM numbered;

    RETURN v_result;
END;
$function$;

-- =====================================================
-- 7. RESTRICT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_public_record(UUID, BIGINT),
    public.meeting_create(
        BIGINT, TEXT, TEXT, TEXT, TEXT,
        TIMESTAMPTZ, INTEGER, INTEGER
    ),
    public.meeting_get(BIGINT, UUID),
    public.meeting_update(BIGINT, UUID, TEXT, TEXT),
    public.meeting_cancel(BIGINT, UUID),
    public.meeting_list(BIGINT, TEXT, INTEGER, INTEGER)
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_create(
        BIGINT, TEXT, TEXT, TEXT, TEXT,
        TIMESTAMPTZ, INTEGER, INTEGER
    ),
    public.meeting_get(BIGINT, UUID),
    public.meeting_update(BIGINT, UUID, TEXT, TEXT),
    public.meeting_cancel(BIGINT, UUID),
    public.meeting_list(BIGINT, TEXT, INTEGER, INTEGER)
TO tulinkup_backend;

COMMIT;

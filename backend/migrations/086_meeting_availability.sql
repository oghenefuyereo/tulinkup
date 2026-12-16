BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. WEEKLY APPOINTMENT AVAILABILITY
-- =====================================================

CREATE TABLE public.meeting_availability (
    availability_id UUID PRIMARY KEY
        DEFAULT gen_random_uuid(),

    user_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    day_of_week SMALLINT NOT NULL,

    start_time TIME WITHOUT TIME ZONE NOT NULL,

    end_time TIME WITHOUT TIME ZONE NOT NULL,

    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT meeting_availability_day_check
        CHECK (day_of_week BETWEEN 1 AND 7),

    CONSTRAINT meeting_availability_time_check
        CHECK (
            start_time < end_time
            AND end_time - start_time >= INTERVAL '15 minutes'
        ),

    CONSTRAINT meeting_availability_alignment_check
        CHECK (
            EXTRACT(SECOND FROM start_time) = 0
            AND EXTRACT(SECOND FROM end_time) = 0
            AND EXTRACT(MINUTE FROM start_time)::INTEGER % 15 = 0
            AND EXTRACT(MINUTE FROM end_time)::INTEGER % 15 = 0
        ),

    CONSTRAINT meeting_availability_unique_period
        UNIQUE (
            user_id,
            day_of_week,
            start_time,
            end_time
        )
);

CREATE INDEX meeting_availability_owner_day_idx
ON public.meeting_availability (
    user_id,
    day_of_week,
    start_time
);

ALTER TABLE public.meeting_availability
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.meeting_availability
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

-- =====================================================
-- 2. INTERNAL AVAILABILITY RECORD
-- =====================================================

CREATE FUNCTION public.meeting_availability_record(
    p_actor_id BIGINT,
    p_availability_id UUID
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT jsonb_build_object(
        'availabilityId', a.availability_id,
        'userId', a.user_id::TEXT,
        'dayOfWeek', a.day_of_week,
        'startTime', to_char(a.start_time, 'HH24:MI'),
        'endTime', to_char(a.end_time, 'HH24:MI'),
        'isEnabled', a.is_enabled,
        'createdAt', a.created_at,
        'updatedAt', a.updated_at
    )
    FROM public.meeting_availability a
    WHERE a.user_id = p_actor_id
      AND a.availability_id = p_availability_id
      AND public.meeting_is_eligible_user(p_actor_id);
$function$;

-- =====================================================
-- 3. LIST PERSONAL AVAILABILITY
-- =====================================================

CREATE FUNCTION public.meeting_list_availability(
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_time_zone TEXT;
    v_availability JSONB;
BEGIN
    PERFORM public.meeting_require_actor(
        p_actor_id
    );

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    SELECT COALESCE(
        (
            SELECT mp.time_zone
            FROM public.meeting_preferences mp
            WHERE mp.user_id = p_actor_id
        ),
        'UTC'
    )
    INTO v_time_zone;

    SELECT COALESCE(
        jsonb_agg(
            public.meeting_availability_record(
                p_actor_id,
                a.availability_id
            )
            ORDER BY
                a.day_of_week,
                a.start_time,
                a.availability_id
        ),
        '[]'::JSONB
    )
    INTO v_availability
    FROM public.meeting_availability a
    WHERE a.user_id = p_actor_id;

    RETURN jsonb_build_object(
        'timeZone', v_time_zone,
        'availability', v_availability
    );
END;
$function$;

-- =====================================================
-- 4. CREATE OR UPDATE AVAILABILITY
-- =====================================================

CREATE FUNCTION public.meeting_set_availability(
    p_actor_id BIGINT,
    p_availability_id UUID,
    p_day_of_week INTEGER,
    p_start_time TIME WITHOUT TIME ZONE,
    p_end_time TIME WITHOUT TIME ZONE,
    p_is_enabled BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_availability_id UUID;
    v_count INTEGER;
BEGIN
    PERFORM public.meeting_require_actor(
        p_actor_id
    );

    IF p_day_of_week IS NULL
       OR p_day_of_week NOT BETWEEN 1 AND 7
       OR p_start_time IS NULL
       OR p_end_time IS NULL
       OR p_start_time >= p_end_time
       OR p_end_time - p_start_time < INTERVAL '15 minutes'
       OR EXTRACT(SECOND FROM p_start_time) <> 0
       OR EXTRACT(SECOND FROM p_end_time) <> 0
       OR EXTRACT(MINUTE FROM p_start_time)::INTEGER % 15 <> 0
       OR EXTRACT(MINUTE FROM p_end_time)::INTEGER % 15 <> 0
       OR p_is_enabled IS NULL
    THEN
        RAISE EXCEPTION 'Invalid availability settings.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    -- Serialize availability changes for this owner.
    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'meeting-availability:' || p_actor_id::TEXT,
            0
        )
    );

    IF p_availability_id IS NOT NULL THEN
        PERFORM 1
        FROM public.meeting_availability a
        WHERE a.availability_id = p_availability_id
          AND a.user_id = p_actor_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Availability not found.'
                USING ERRCODE = 'P0404';
        END IF;
    ELSE
        SELECT COUNT(*)
        INTO v_count
        FROM public.meeting_availability a
        WHERE a.user_id = p_actor_id;

        IF v_count >= 56 THEN
            RAISE EXCEPTION 'Availability limit reached.'
                USING ERRCODE = 'P0409';
        END IF;
    END IF;

    -- Prevent duplicate periods, including disabled ones.
    IF EXISTS (
        SELECT 1
        FROM public.meeting_availability a
        WHERE a.user_id = p_actor_id
          AND a.day_of_week = p_day_of_week
          AND a.start_time = p_start_time
          AND a.end_time = p_end_time
          AND a.availability_id
              IS DISTINCT FROM p_availability_id
    ) THEN
        RAISE EXCEPTION 'Availability period already exists.'
            USING ERRCODE = 'P0409';
    END IF;

    -- Enabled periods cannot overlap.
    IF p_is_enabled AND EXISTS (
        SELECT 1
        FROM public.meeting_availability a
        WHERE a.user_id = p_actor_id
          AND a.day_of_week = p_day_of_week
          AND a.is_enabled = TRUE
          AND a.availability_id
              IS DISTINCT FROM p_availability_id
          AND a.start_time < p_end_time
          AND a.end_time > p_start_time
    ) THEN
        RAISE EXCEPTION 'Availability periods overlap.'
            USING ERRCODE = 'P0409';
    END IF;

    IF p_availability_id IS NULL THEN

        INSERT INTO public.meeting_availability (
            user_id,
            day_of_week,
            start_time,
            end_time,
            is_enabled
        )
        VALUES (
            p_actor_id,
            p_day_of_week,
            p_start_time,
            p_end_time,
            p_is_enabled
        )
        RETURNING availability_id
        INTO v_availability_id;

    ELSE

        UPDATE public.meeting_availability a
        SET
            day_of_week = p_day_of_week,
            start_time = p_start_time,
            end_time = p_end_time,
            is_enabled = p_is_enabled,
            updated_at = clock_timestamp()
        WHERE a.availability_id = p_availability_id
          AND a.user_id = p_actor_id
          AND (
              a.day_of_week,
              a.start_time,
              a.end_time,
              a.is_enabled
          ) IS DISTINCT FROM (
              p_day_of_week,
              p_start_time,
              p_end_time,
              p_is_enabled
          );

        v_availability_id := p_availability_id;

    END IF;

    RETURN jsonb_build_object(
        'availability',
        public.meeting_availability_record(
            p_actor_id,
            v_availability_id
        )
    );
END;
$function$;

-- =====================================================
-- 5. REMOVE AVAILABILITY
-- =====================================================

CREATE FUNCTION public.meeting_delete_availability(
    p_actor_id BIGINT,
    p_availability_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    PERFORM public.meeting_require_actor(
        p_actor_id
    );

    IF p_availability_id IS NULL THEN
        RAISE EXCEPTION 'Invalid availability ID.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'meeting-availability:' || p_actor_id::TEXT,
            0
        )
    );

    DELETE FROM public.meeting_availability
    WHERE availability_id = p_availability_id
      AND user_id = p_actor_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Availability not found.'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'availabilityId', p_availability_id,
        'deleted', TRUE
    );
END;
$function$;

-- =====================================================
-- 6. RESTRICT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_availability_record(
        BIGINT, UUID
    ),
    public.meeting_list_availability(
        BIGINT
    ),
    public.meeting_set_availability(
        BIGINT, UUID, INTEGER,
        TIME WITHOUT TIME ZONE,
        TIME WITHOUT TIME ZONE,
        BOOLEAN
    ),
    public.meeting_delete_availability(
        BIGINT, UUID
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_list_availability(
        BIGINT
    ),
    public.meeting_set_availability(
        BIGINT, UUID, INTEGER,
        TIME WITHOUT TIME ZONE,
        TIME WITHOUT TIME ZONE,
        BOOLEAN
    ),
    public.meeting_delete_availability(
        BIGINT, UUID
    )
TO tulinkup_backend;

COMMIT;

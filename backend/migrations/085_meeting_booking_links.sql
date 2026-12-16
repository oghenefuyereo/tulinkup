BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. PERSONAL BOOKING LINKS
-- =====================================================

CREATE TABLE public.meeting_booking_links (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,

    slug TEXT NOT NULL UNIQUE,

    title TEXT NOT NULL DEFAULT 'Personal appointments',

    description TEXT NOT NULL DEFAULT '',

    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT meeting_booking_links_slug_check
        CHECK (
            char_length(slug) BETWEEN 3 AND 60
            AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        ),

    CONSTRAINT meeting_booking_links_title_check
        CHECK (
            char_length(btrim(title)) BETWEEN 1 AND 150
        ),

    CONSTRAINT meeting_booking_links_description_check
        CHECK (
            char_length(description) <= 2000
        )
);

ALTER TABLE public.meeting_booking_links
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.meeting_booking_links
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

-- =====================================================
-- 2. VALIDATE BOOKING LINK SLUG
-- =====================================================

CREATE FUNCTION public.meeting_valid_booking_slug(
    p_slug TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        p_slug IS NOT NULL
        AND char_length(p_slug) BETWEEN 3 AND 60
        AND p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        AND p_slug NOT IN (
            'admin',
            'administrator',
            'api',
            'auth',
            'book',
            'booking',
            'bookings',
            'create',
            'dashboard',
            'help',
            'login',
            'logout',
            'meetings',
            'new',
            'null',
            'profile',
            'register',
            'root',
            'settings',
            'support',
            'system',
            'tulinkup',
            'undefined'
        );
$function$;

-- =====================================================
-- 3. INTERNAL OWNER BOOKING LINK RECORD
-- =====================================================

CREATE FUNCTION public.meeting_booking_link_record(
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT jsonb_build_object(
        'userId', bl.user_id::TEXT,
        'slug', bl.slug,
        'title', bl.title,
        'description', bl.description,
        'isEnabled', bl.is_enabled,
        'appointmentsEnabled',
            COALESCE(mp.appointments_enabled, FALSE),
        'isBookable',
            bl.is_enabled
            AND COALESCE(mp.appointments_enabled, FALSE),
        'createdAt', bl.created_at,
        'updatedAt', bl.updated_at
    )
    FROM public.meeting_booking_links bl
    LEFT JOIN public.meeting_preferences mp
      ON mp.user_id = bl.user_id
    WHERE bl.user_id = p_actor_id
      AND public.meeting_is_eligible_user(bl.user_id);
$function$;

-- =====================================================
-- 4. GET PERSONAL BOOKING LINK
-- =====================================================

CREATE FUNCTION public.meeting_get_booking_link(
    p_actor_id BIGINT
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

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    RETURN jsonb_build_object(
        'bookingLink',
        public.meeting_booking_link_record(
            p_actor_id
        )
    );
END;
$function$;

-- =====================================================
-- 5. CREATE OR UPDATE PERSONAL BOOKING LINK
-- =====================================================

CREATE FUNCTION public.meeting_set_booking_link(
    p_actor_id BIGINT,
    p_slug TEXT,
    p_title TEXT,
    p_description TEXT,
    p_is_enabled BOOLEAN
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

    IF NOT public.meeting_valid_booking_slug(
           p_slug
       )
       OR p_title IS NULL
       OR char_length(btrim(p_title))
           NOT BETWEEN 1 AND 150
       OR p_description IS NULL
       OR char_length(p_description) > 2000
       OR p_is_enabled IS NULL
    THEN
        RAISE EXCEPTION 'Invalid booking link settings.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'update'
    );

    BEGIN
        INSERT INTO public.meeting_booking_links AS bl (
            user_id,
            slug,
            title,
            description,
            is_enabled
        )
        VALUES (
            p_actor_id,
            p_slug,
            btrim(p_title),
            btrim(p_description),
            p_is_enabled
        )
        ON CONFLICT (user_id)
        DO UPDATE SET
            slug = EXCLUDED.slug,
            title = EXCLUDED.title,
            description = EXCLUDED.description,
            is_enabled = EXCLUDED.is_enabled,
            updated_at = clock_timestamp()
        WHERE (
            bl.slug,
            bl.title,
            bl.description,
            bl.is_enabled
        ) IS DISTINCT FROM (
            EXCLUDED.slug,
            EXCLUDED.title,
            EXCLUDED.description,
            EXCLUDED.is_enabled
        );

    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Booking link is unavailable.'
            USING ERRCODE = 'P0409';
    END;

    RETURN jsonb_build_object(
        'bookingLink',
        public.meeting_booking_link_record(
            p_actor_id
        )
    );
END;
$function$;

-- =====================================================
-- 6. RESOLVE SHAREABLE BOOKING LINK
-- =====================================================

CREATE FUNCTION public.meeting_resolve_booking_link(
    p_actor_id BIGINT,
    p_slug TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    PERFORM public.meeting_require_actor(
        p_actor_id
    );

    IF NOT public.meeting_valid_booking_slug(
        p_slug
    ) THEN
        RAISE EXCEPTION 'Booking link not found.'
            USING ERRCODE = 'P0404';
    END IF;

    PERFORM public.meeting_check_rate(
        p_actor_id, 'read'
    );

    SELECT jsonb_build_object(
        'slug', bl.slug,
        'title', bl.title,
        'description', bl.description,
        'hostId', bl.user_id::TEXT,
        'hostName',
            COALESCE(
                NULLIF(
                    btrim(
                        CASE
                            WHEN u.role = 'tutor'
                            THEN tp.display_name
                            ELSE sp.display_name
                        END
                    ),
                    ''
                ),
                u.full_name
            ),
        'hostRole', u.role,
        'timeZone', mp.time_zone,
        'isOwner', bl.user_id = p_actor_id,
        'canRequestAppointment',
            bl.user_id <> p_actor_id,
        'freeOfCharge', TRUE
    )
    INTO v_result
    FROM public.meeting_booking_links bl
    JOIN public.users u
      ON u.id = bl.user_id
    JOIN public.meeting_preferences mp
      ON mp.user_id = bl.user_id
    LEFT JOIN public.student_profiles sp
      ON sp.user_id = bl.user_id
    LEFT JOIN public.tutor_profiles tp
      ON tp.user_id = bl.user_id
    WHERE bl.slug = p_slug
      AND bl.is_enabled = TRUE
      AND mp.appointments_enabled = TRUE
      AND public.meeting_is_eligible_user(
          bl.user_id
      )
      AND NOT public.meeting_users_are_blocked(
          p_actor_id,
          bl.user_id
      );

    IF v_result IS NULL THEN
        RAISE EXCEPTION 'Booking link not found.'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'bookingPage',
        v_result
    );
END;
$function$;

-- =====================================================
-- 7. RESTRICT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.meeting_valid_booking_slug(TEXT),
    public.meeting_booking_link_record(BIGINT),
    public.meeting_get_booking_link(BIGINT),
    public.meeting_set_booking_link(
        BIGINT, TEXT, TEXT, TEXT, BOOLEAN
    ),
    public.meeting_resolve_booking_link(
        BIGINT, TEXT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.meeting_get_booking_link(BIGINT),
    public.meeting_set_booking_link(
        BIGINT, TEXT, TEXT, TEXT, BOOLEAN
    ),
    public.meeting_resolve_booking_link(
        BIGINT, TEXT
    )
TO tulinkup_backend;

COMMIT;

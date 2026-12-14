BEGIN;

CREATE TABLE public.student_community_discovery_limits (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,

    window_start TIMESTAMPTZ NOT NULL,

    request_count SMALLINT NOT NULL,

    CONSTRAINT community_discovery_valid_count
        CHECK (request_count BETWEEN 1 AND 20)
);

ALTER TABLE public.student_community_discovery_limits
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.student_community_discovery_limits
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

CREATE FUNCTION public.community_discover_students_limited(
    p_actor_id BIGINT,
    p_filter TEXT DEFAULT 'all',
    p_search TEXT DEFAULT '',
    p_page INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_window TIMESTAMPTZ;
    v_count SMALLINT;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = p_actor_id
          AND role = 'student'
          AND account_status = 'active'
          AND email_verified_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Community access denied'
            USING ERRCODE = '42501';
    END IF;

    v_window := date_trunc('minute', NOW());

    INSERT INTO public.student_community_discovery_limits AS limits (
        user_id,
        window_start,
        request_count
    )
    VALUES (
        p_actor_id,
        v_window,
        1
    )
    ON CONFLICT (user_id)
    DO UPDATE SET
        window_start = GREATEST(
            limits.window_start,
            EXCLUDED.window_start
        ),

        request_count = CASE
            WHEN limits.window_start < EXCLUDED.window_start
            THEN 1
            ELSE limits.request_count + 1
        END

    WHERE
        limits.window_start < EXCLUDED.window_start
        OR limits.request_count < 20

    RETURNING request_count INTO v_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community discovery rate limit exceeded'
            USING ERRCODE = 'P0429';
    END IF;

    RETURN public.community_discover_students(
        p_actor_id,
        p_filter,
        p_search,
        p_page
    );
END;
$$;

-- Prevent the backend from bypassing the rate limit.
REVOKE EXECUTE ON FUNCTION
    public.community_discover_students(
        BIGINT, TEXT, TEXT, INTEGER
    )
FROM tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_discover_students_limited(
        BIGINT, TEXT, TEXT, INTEGER
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_discover_students_limited(
        BIGINT, TEXT, TEXT, INTEGER
    )
TO tulinkup_backend;

COMMIT;

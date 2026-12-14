BEGIN;

CREATE TABLE public.community_posts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    author_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    post_type TEXT NOT NULL DEFAULT 'text'
        CHECK (post_type = 'text'),

    content TEXT NOT NULL
        CHECK (
            char_length(btrim(content)) BETWEEN 1 AND 5000
            AND content ~ '[^[:space:]]'
        ),

    visibility TEXT NOT NULL DEFAULT 'followers'
        CHECK (
            visibility IN (
                'community',
                'followers',
                'only_me'
            )
        ),

    moderation_status TEXT NOT NULL DEFAULT 'active'
        CHECK (
            moderation_status IN (
                'active',
                'hidden',
                'removed'
            )
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,

    CHECK (updated_at >= created_at),
    CHECK (edited_at IS NULL OR edited_at >= created_at),
    CHECK (deleted_at IS NULL OR deleted_at >= created_at)
);

CREATE INDEX community_posts_feed_idx
    ON public.community_posts (
        created_at DESC,
        id DESC
    )
    WHERE deleted_at IS NULL
      AND moderation_status = 'active';

CREATE INDEX community_posts_author_idx
    ON public.community_posts (
        author_id,
        created_at DESC,
        id DESC
    )
    WHERE deleted_at IS NULL;

CREATE TABLE public.community_post_rate_limits (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    action TEXT NOT NULL
        CHECK (action IN ('read', 'write')),

    window_start TIMESTAMPTZ NOT NULL,

    request_count INTEGER NOT NULL
        CHECK (request_count BETWEEN 1 AND 60),

    PRIMARY KEY (user_id, action)
);

ALTER TABLE public.community_posts
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_post_rate_limits
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.community_posts,
    public.community_post_rate_limits
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON SEQUENCE
    public.community_posts_id_seq
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;


-- Verify the current student's eligibility.

CREATE FUNCTION public.community_posts_require_actor(
    p_actor_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM 1
    FROM public.users
    WHERE id = p_actor_id
      AND role = 'student'
      AND account_status = 'active'
      AND email_verified_at IS NOT NULL
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community access denied'
            USING ERRCODE = '42501';
    END IF;
END;
$$;


-- Enforce independent post request limits.

CREATE FUNCTION public.community_posts_check_rate(
    p_actor_id BIGINT,
    p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_window TIMESTAMPTZ;
    v_limit INTEGER;
    v_count INTEGER;
BEGIN
    PERFORM public.community_posts_require_actor(p_actor_id);

    IF p_action IS NULL
       OR p_action NOT IN ('read', 'write')
    THEN
        RAISE EXCEPTION 'Invalid post action'
            USING ERRCODE = '22023';
    END IF;

    v_window := date_trunc('minute', clock_timestamp());

    v_limit := CASE
        WHEN p_action = 'read' THEN 60
        ELSE 10
    END;

    INSERT INTO public.community_post_rate_limits AS limits (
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
        OR limits.request_count < v_limit
    RETURNING request_count INTO v_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community post rate limit exceeded'
            USING ERRCODE = 'P0429';
    END IF;
END;
$$;


-- Evaluate post visibility using current account preferences.

CREATE FUNCTION public.community_posts_can_view(
    p_actor_id BIGINT,
    p_author_id BIGINT,
    p_visibility TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_private BOOLEAN;
    v_discoverable BOOLEAN;
    v_following BOOLEAN;
BEGIN
    IF p_actor_id IS NULL
       OR p_author_id IS NULL
       OR p_visibility IS NULL
       OR p_visibility NOT IN (
           'community', 'followers', 'only_me'
       )
    THEN
        RETURN FALSE;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = p_actor_id
          AND role = 'student'
          AND account_status = 'active'
          AND email_verified_at IS NOT NULL
    ) THEN
        RETURN FALSE;
    END IF;

    SELECT
        COALESCE(cp.private_account, TRUE),
        COALESCE(cp.discoverable, FALSE)
    INTO
        v_private,
        v_discoverable
    FROM public.users u
    LEFT JOIN public.student_community_preferences cp
        ON cp.user_id = u.id
    WHERE u.id = p_author_id
      AND u.role = 'student'
      AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF p_actor_id = p_author_id THEN
        RETURN TRUE;
    END IF;

    IF p_visibility = 'only_me' THEN
        RETURN FALSE;
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.user_blocks b
        WHERE (
            b.blocker_id = p_actor_id
            AND b.blocked_id = p_author_id
        )
        OR (
            b.blocker_id = p_author_id
            AND b.blocked_id = p_actor_id
        )
    ) THEN
        RETURN FALSE;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.student_follow_requests f
        WHERE f.follower_id = p_actor_id
          AND f.followed_id = p_author_id
          AND f.status = 'accepted'
    )
    INTO v_following;

    IF p_visibility = 'followers'
       OR v_private
       OR NOT v_discoverable
    THEN
        RETURN v_following;
    END IF;

    RETURN p_visibility = 'community';
END;
$$;


-- Internal helpers cannot be invoked directly by application roles.

REVOKE ALL ON FUNCTION
    public.community_posts_require_actor(BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_check_rate(BIGINT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_can_view(BIGINT, BIGINT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;



-- Validate text and audience.

CREATE FUNCTION public.community_posts_validate(
    p_content TEXT,
    p_visibility TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_content IS NULL
       OR char_length(p_content) > 5000
       OR p_content !~ '[^[:space:]]'
       OR p_visibility IS NULL
       OR p_visibility NOT IN (
           'community', 'followers', 'only_me'
       )
    THEN
        RAISE EXCEPTION 'Invalid post content or visibility'
            USING ERRCODE = '22023';
    END IF;
END;
$$;


-- Create a new educational text post.

CREATE FUNCTION public.community_posts_create(
    p_actor_id BIGINT,
    p_content TEXT,
    p_visibility TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_post public.community_posts%ROWTYPE;
BEGIN
    PERFORM public.community_posts_validate(
        p_content, p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    INSERT INTO public.community_posts (
        author_id,
        content,
        visibility
    )
    VALUES (
        p_actor_id,
        btrim(p_content),
        p_visibility
    )
    RETURNING * INTO v_post;

    RETURN jsonb_build_object(
        'postId', v_post.id::text,
        'createdAt', v_post.created_at,
        'visibility', v_post.visibility
    );
END;
$$;


-- Retrieve authorized posts using cursor pagination.

CREATE FUNCTION public.community_posts_list(
    p_actor_id BIGINT,
    p_limit INTEGER DEFAULT 20,
    p_before_created_at TIMESTAMPTZ DEFAULT NULL,
    p_before_id BIGINT DEFAULT NULL,
    p_author_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF p_limit IS NULL
       OR p_limit NOT BETWEEN 1 AND 20
       OR (
           (p_before_created_at IS NULL)
           <> (p_before_id IS NULL)
       )
       OR (p_before_id IS NOT NULL AND p_before_id <= 0)
       OR (p_author_id IS NOT NULL AND p_author_id <= 0)
    THEN
        RAISE EXCEPTION 'Invalid feed pagination'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'read'
    );

    WITH eligible AS (
        SELECT
            p.id,
            p.author_id,
            p.post_type,
            p.content,
            p.visibility,
            p.created_at,
            p.edited_at,
            COALESCE(
                NULLIF(btrim(sp.display_name), ''),
                u.full_name
            ) AS display_name

        FROM public.community_posts p

        JOIN public.users u
          ON u.id = p.author_id

        LEFT JOIN public.student_profiles sp
          ON sp.user_id = p.author_id

        WHERE p.deleted_at IS NULL
          AND p.moderation_status = 'active'

          AND (
              p_author_id IS NULL
              OR p.author_id = p_author_id
          )

          AND (
              p_before_created_at IS NULL
              OR (p.created_at, p.id)
                 < (p_before_created_at, p_before_id)
          )

          AND public.community_posts_can_view(
              p_actor_id,
              p.author_id,
              p.visibility
          )

        ORDER BY p.created_at DESC, p.id DESC

        LIMIT (p_limit + 1)
    ),

    page AS (
        SELECT *
        FROM eligible
        ORDER BY created_at DESC, id DESC
        LIMIT p_limit
    )

    SELECT jsonb_build_object(
        'posts',
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'postId', id::text,
                        'authorId', author_id::text,
                        'authorName', display_name,
                        'postType', post_type,
                        'content', content,
                        'visibility', visibility,
                        'createdAt', created_at,
                        'editedAt', edited_at,
                        'isOwner', author_id = p_actor_id
                    )
                    ORDER BY created_at DESC, id DESC
                )
                FROM page
            ),
            '[]'::jsonb
        ),

        'hasMore',
        (SELECT count(*) FROM eligible) > p_limit,

        'nextCursor',
        CASE
            WHEN (SELECT count(*) FROM eligible) > p_limit
            THEN (
                SELECT jsonb_build_object(
                    'createdAt', created_at,
                    'postId', id::text
                )
                FROM page
                ORDER BY created_at ASC, id ASC
                LIMIT 1
            )
            ELSE NULL
        END
    )
    INTO v_result;

    RETURN v_result;
END;
$$;


-- Edit a post owned by the authenticated student.

CREATE FUNCTION public.community_posts_update(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_content TEXT,
    p_visibility TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_post public.community_posts%ROWTYPE;
BEGIN
    IF p_post_id IS NULL OR p_post_id <= 0 THEN
        RAISE EXCEPTION 'Invalid post ID'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_validate(
        p_content, p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    UPDATE public.community_posts
    SET
        content = btrim(p_content),
        visibility = p_visibility,
        updated_at = clock_timestamp(),
        edited_at = clock_timestamp()

    WHERE id = p_post_id
      AND author_id = p_actor_id
      AND deleted_at IS NULL
      AND moderation_status = 'active'

    RETURNING * INTO v_post;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('available', FALSE);
    END IF;

    RETURN jsonb_build_object(
        'available', TRUE,
        'postId', v_post.id::text,
        'editedAt', v_post.edited_at,
        'visibility', v_post.visibility
    );
END;
$$;


-- Soft-delete a post owned by the authenticated student.

CREATE FUNCTION public.community_posts_delete(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_post_id IS NULL OR p_post_id <= 0 THEN
        RAISE EXCEPTION 'Invalid post ID'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    UPDATE public.community_posts
    SET
        deleted_at = clock_timestamp(),
        updated_at = clock_timestamp()

    WHERE id = p_post_id
      AND author_id = p_actor_id
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('available', FALSE);
    END IF;

    RETURN jsonb_build_object(
        'available', TRUE,
        'deleted', TRUE,
        'postId', p_post_id::text
    );
END;
$$;


-- Restrict direct execution.

REVOKE ALL ON FUNCTION
    public.community_posts_validate(TEXT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_create(BIGINT, TEXT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_update(
        BIGINT, BIGINT, TEXT, TEXT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_delete(BIGINT, BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;


-- Grant only the required application operations.

GRANT EXECUTE ON FUNCTION
    public.community_posts_create(BIGINT, TEXT, TEXT)
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_posts_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT
    )
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_posts_update(
        BIGINT, BIGINT, TEXT, TEXT
    )
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_posts_delete(BIGINT, BIGINT)
TO tulinkup_backend;


COMMIT;

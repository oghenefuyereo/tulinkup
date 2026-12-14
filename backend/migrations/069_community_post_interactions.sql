BEGIN;

-- =====================================================
-- COMMUNITY POST REACTIONS
-- =====================================================

CREATE TABLE public.community_post_reactions (
    post_id BIGINT NOT NULL
        REFERENCES public.community_posts(id)
        ON DELETE CASCADE,

    user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    reaction_type TEXT NOT NULL
        CHECK (
            reaction_type IN (
                'like',
                'love',
                'well_done',
                'insightful',
                'celebrate',
                'thought_provoking'
            )
        ),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (post_id, user_id),

    CHECK (updated_at >= created_at)
);

CREATE INDEX community_post_reactions_type_idx
    ON public.community_post_reactions (
        post_id,
        reaction_type
    );

CREATE INDEX community_post_reactions_user_idx
    ON public.community_post_reactions (user_id);


-- =====================================================
-- COMMUNITY POST COMMENTS AND REPLIES
-- =====================================================

CREATE TABLE public.community_post_comments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    post_id BIGINT NOT NULL
        REFERENCES public.community_posts(id)
        ON DELETE CASCADE,

    author_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    parent_comment_id BIGINT,

    content TEXT NOT NULL
        CHECK (
            char_length(btrim(content))
                BETWEEN 1 AND 2000
            AND content ~ '[^[:space:]]'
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

    UNIQUE (post_id, id),

    FOREIGN KEY (post_id, parent_comment_id)
        REFERENCES public.community_post_comments (
            post_id,
            id
        )
        ON DELETE CASCADE,

    CHECK (
        parent_comment_id IS NULL
        OR parent_comment_id <> id
    ),

    CHECK (updated_at >= created_at),

    CHECK (
        edited_at IS NULL
        OR edited_at >= created_at
    ),

    CHECK (
        deleted_at IS NULL
        OR deleted_at >= created_at
    )
);

CREATE INDEX community_post_comments_feed_idx
    ON public.community_post_comments (
        post_id,
        created_at DESC,
        id DESC
    )
    WHERE deleted_at IS NULL
      AND moderation_status = 'active';

CREATE INDEX community_post_comments_replies_idx
    ON public.community_post_comments (
        post_id,
        parent_comment_id,
        created_at,
        id
    )
    WHERE deleted_at IS NULL
      AND moderation_status = 'active';

CREATE INDEX community_post_comments_author_idx
    ON public.community_post_comments (
        author_id,
        created_at DESC
    );


-- =====================================================
-- INTERACTION RATE LIMITS
-- =====================================================

CREATE TABLE public.community_interaction_rate_limits (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    action TEXT NOT NULL
        CHECK (
            action IN (
                'read',
                'reaction',
                'comment'
            )
        ),

    window_start TIMESTAMPTZ NOT NULL,

    request_count INTEGER NOT NULL
        CHECK (
            request_count BETWEEN 1 AND 120
        ),

    PRIMARY KEY (user_id, action)
);


-- =====================================================
-- ROW LEVEL SECURITY
-- =====================================================

ALTER TABLE public.community_post_reactions
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_post_comments
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_interaction_rate_limits
    ENABLE ROW LEVEL SECURITY;


-- =====================================================
-- RESTRICT DIRECT TABLE ACCESS
-- =====================================================

REVOKE ALL ON TABLE
    public.community_post_reactions,
    public.community_post_comments,
    public.community_interaction_rate_limits
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

REVOKE ALL ON SEQUENCE
    public.community_post_comments_id_seq
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;


-- =====================================================
-- INTERACTION RATE LIMITING
-- =====================================================

CREATE FUNCTION public.community_interactions_check_rate(
    p_actor_id BIGINT,
    p_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_limit INTEGER;
    v_window TIMESTAMPTZ;
    v_count INTEGER;
BEGIN
    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    v_limit := CASE p_action
        WHEN 'read' THEN 120
        WHEN 'reaction' THEN 30
        WHEN 'comment' THEN 15
        ELSE NULL
    END;

    IF v_limit IS NULL THEN
        RAISE EXCEPTION 'Invalid interaction action.'
            USING ERRCODE = '22023';
    END IF;

    v_window := date_trunc(
        'minute',
        clock_timestamp()
    );

    INSERT INTO public.community_interaction_rate_limits
        AS limits (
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
            WHEN limits.window_start
                < EXCLUDED.window_start
            THEN 1
            ELSE limits.request_count + 1
        END
    WHERE limits.window_start
            < EXCLUDED.window_start
       OR limits.request_count < v_limit
    RETURNING request_count INTO v_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Interaction rate limit exceeded.'
            USING ERRCODE = 'P0429';
    END IF;
END;
$$;


-- =====================================================
-- POST ACCESS VALIDATION
-- =====================================================

CREATE FUNCTION public.community_interactions_require_post(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_post public.community_posts%ROWTYPE;
BEGIN
    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    IF p_post_id IS NULL OR p_post_id <= 0 THEN
        RAISE EXCEPTION 'Invalid post identifier.'
            USING ERRCODE = '22023';
    END IF;

    SELECT p.*
    INTO v_post
    FROM public.community_posts p
    WHERE p.id = p_post_id
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Post unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    IF public.community_posts_can_view(
        p_actor_id,
        v_post.author_id,
        v_post.visibility
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'Post unavailable.'
            USING ERRCODE = 'P0404';
    END IF;
END;
$$;


-- =====================================================
-- INTERACTION AUTHOR VISIBILITY
-- =====================================================

CREATE FUNCTION public.community_interactions_can_view_author(
    p_actor_id BIGINT,
    p_author_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT
        EXISTS (
            SELECT 1
            FROM public.users u
            WHERE u.id = p_actor_id
              AND u.role = 'student'
              AND u.account_status = 'active'
              AND u.email_verified_at IS NOT NULL
        )
        AND EXISTS (
            SELECT 1
            FROM public.users u
            WHERE u.id = p_author_id
              AND u.role = 'student'
              AND u.account_status = 'active'
              AND u.email_verified_at IS NOT NULL
        )
        AND NOT EXISTS (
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
        );
$$;


-- =====================================================
-- COMMENT CONTENT VALIDATION
-- =====================================================

CREATE FUNCTION public.community_interactions_validate_comment(
    p_content TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_content IS NULL
       OR char_length(p_content) > 2000
       OR p_content !~ '[^[:space:]]'
    THEN
        RAISE EXCEPTION 'Invalid comment content.'
            USING ERRCODE = '22023';
    END IF;
END;
$$;


-- =====================================================
-- REPLY VALIDATION
-- =====================================================

CREATE FUNCTION public.community_interactions_require_parent(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_parent_comment_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_parent public.community_post_comments%ROWTYPE;
BEGIN
    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    IF p_parent_comment_id IS NULL THEN
        RETURN;
    END IF;

    IF p_parent_comment_id <= 0 THEN
        RAISE EXCEPTION 'Invalid comment identifier.'
            USING ERRCODE = '22023';
    END IF;

    SELECT c.*
    INTO v_parent
    FROM public.community_post_comments c
    WHERE c.id = p_parent_comment_id
      AND c.post_id = p_post_id
      AND c.deleted_at IS NULL
      AND c.moderation_status = 'active'
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comment unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    IF public.community_interactions_can_view_author(
        p_actor_id,
        v_parent.author_id
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'Comment unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_parent.parent_comment_id IS NOT NULL THEN
        RAISE EXCEPTION 'Nested replies are not supported.'
            USING ERRCODE = '22023';
    END IF;
END;
$$;


-- =====================================================
-- RESTRICT INTERNAL FUNCTION EXECUTION
-- =====================================================

REVOKE ALL ON FUNCTION
    public.community_interactions_check_rate(BIGINT, TEXT),
    public.community_interactions_require_post(BIGINT, BIGINT),
    public.community_interactions_can_view_author(BIGINT, BIGINT),
    public.community_interactions_validate_comment(TEXT),
    public.community_interactions_require_parent(BIGINT, BIGINT, BIGINT)
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;


-- =====================================================
-- PRIVACY-AWARE COMMENT VISIBILITY
-- =====================================================

CREATE FUNCTION public.community_interactions_can_view_comment(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_comment_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.community_post_comments c
        WHERE c.id = p_comment_id
          AND c.post_id = p_post_id
          AND c.deleted_at IS NULL
          AND c.moderation_status = 'active'
          AND public.community_interactions_can_view_author(
              p_actor_id,
              c.author_id
          )
          AND (
              c.parent_comment_id IS NULL
              OR EXISTS (
                  SELECT 1
                  FROM public.community_post_comments parent
                  WHERE parent.id = c.parent_comment_id
                    AND parent.post_id = c.post_id
                    AND parent.parent_comment_id IS NULL
                    AND parent.deleted_at IS NULL
                    AND parent.moderation_status = 'active'
                    AND public.community_interactions_can_view_author(
                        p_actor_id,
                        parent.author_id
                    )
              )
          )
    );
$$;


-- =====================================================
-- INTERNAL INTERACTION SUMMARY
-- =====================================================

CREATE FUNCTION public.community_interactions_summary_internal(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_reactions JSONB;
    v_reaction_count BIGINT;
    v_comment_count BIGINT;
    v_my_reaction TEXT;
BEGIN
    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    SELECT
        COALESCE(
            jsonb_object_agg(
                grouped.reaction_type,
                grouped.total
            ),
            '{}'::JSONB
        ),
        COALESCE(SUM(grouped.total), 0)::BIGINT
    INTO
        v_reactions,
        v_reaction_count
    FROM (
        SELECT
            r.reaction_type,
            COUNT(*) AS total
        FROM public.community_post_reactions r
        WHERE r.post_id = p_post_id
          AND public.community_interactions_can_view_author(
              p_actor_id,
              r.user_id
          )
        GROUP BY r.reaction_type
    ) grouped;

    SELECT r.reaction_type
    INTO v_my_reaction
    FROM public.community_post_reactions r
    WHERE r.post_id = p_post_id
      AND r.user_id = p_actor_id;

    SELECT COUNT(*)
    INTO v_comment_count
    FROM public.community_post_comments c
    WHERE c.post_id = p_post_id
      AND c.deleted_at IS NULL
      AND c.moderation_status = 'active'
      AND public.community_interactions_can_view_comment(
          p_actor_id,
          p_post_id,
          c.id
      );

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'reactionCount', v_reaction_count,
        'reactions', v_reactions,
        'myReaction', v_my_reaction,
        'commentCount', v_comment_count
    );
END;
$$;


-- =====================================================
-- READ INTERACTION SUMMARY
-- =====================================================

CREATE FUNCTION public.community_interactions_get_summary(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'read'
    );

    RETURN public.community_interactions_summary_internal(
        p_actor_id,
        p_post_id
    );
END;
$$;


-- =====================================================
-- ADD OR CHANGE REACTION
-- =====================================================

CREATE FUNCTION public.community_interactions_set_reaction(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_reaction_type TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'reaction'
    );

    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    IF p_reaction_type IS NULL
       OR p_reaction_type NOT IN (
           'like',
           'love',
           'well_done',
           'insightful',
           'celebrate',
           'thought_provoking'
       )
    THEN
        RAISE EXCEPTION 'Invalid reaction type.'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.community_post_reactions AS r (
        post_id,
        user_id,
        reaction_type
    )
    VALUES (
        p_post_id,
        p_actor_id,
        p_reaction_type
    )
    ON CONFLICT (post_id, user_id)
    DO UPDATE SET
        reaction_type = EXCLUDED.reaction_type,
        updated_at = clock_timestamp()
    WHERE r.reaction_type
        IS DISTINCT FROM EXCLUDED.reaction_type;

    RETURN public.community_interactions_summary_internal(
        p_actor_id,
        p_post_id
    );
END;
$$;


-- =====================================================
-- REMOVE PERSONAL REACTION
-- =====================================================

CREATE FUNCTION public.community_interactions_remove_reaction(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'reaction'
    );

    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    DELETE FROM public.community_post_reactions
    WHERE post_id = p_post_id
      AND user_id = p_actor_id;

    RETURN public.community_interactions_summary_internal(
        p_actor_id,
        p_post_id
    );
END;
$$;


-- =====================================================
-- FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.community_interactions_can_view_comment(
        BIGINT, BIGINT, BIGINT
    ),
    public.community_interactions_summary_internal(
        BIGINT, BIGINT
    ),
    public.community_interactions_get_summary(
        BIGINT, BIGINT
    ),
    public.community_interactions_set_reaction(
        BIGINT, BIGINT, TEXT
    ),
    public.community_interactions_remove_reaction(
        BIGINT, BIGINT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_interactions_get_summary(
        BIGINT, BIGINT
    ),
    public.community_interactions_set_reaction(
        BIGINT, BIGINT, TEXT
    ),
    public.community_interactions_remove_reaction(
        BIGINT, BIGINT
    )
TO tulinkup_backend;


-- =====================================================
-- CREATE COMMENT OR REPLY
-- =====================================================

CREATE FUNCTION public.community_interactions_create_comment(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_content TEXT,
    p_parent_comment_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_comment public.community_post_comments%ROWTYPE;
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'comment'
    );

    PERFORM public.community_interactions_validate_comment(
        p_content
    );

    PERFORM public.community_interactions_require_parent(
        p_actor_id,
        p_post_id,
        p_parent_comment_id
    );

    INSERT INTO public.community_post_comments (
        post_id,
        author_id,
        parent_comment_id,
        content
    )
    VALUES (
        p_post_id,
        p_actor_id,
        p_parent_comment_id,
        btrim(p_content)
    )
    RETURNING * INTO v_comment;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'commentId', v_comment.id::TEXT,
        'parentCommentId',
            v_comment.parent_comment_id::TEXT,
        'createdAt', v_comment.created_at,
        'summary',
            public.community_interactions_summary_internal(
                p_actor_id,
                p_post_id
            )
    );
END;
$$;


-- =====================================================
-- LIST COMMENTS OR REPLIES WITH PAGINATION
-- =====================================================

CREATE FUNCTION public.community_interactions_list_comments(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_parent_comment_id BIGINT DEFAULT NULL,
    p_limit INTEGER DEFAULT 20,
    p_before_created_at TIMESTAMPTZ DEFAULT NULL,
    p_before_id BIGINT DEFAULT NULL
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
       OR (
           p_before_id IS NOT NULL
           AND p_before_id <= 0
       )
    THEN
        RAISE EXCEPTION 'Invalid pagination.'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'read'
    );

    PERFORM public.community_interactions_require_parent(
        p_actor_id,
        p_post_id,
        p_parent_comment_id
    );

    WITH eligible AS (
        SELECT
            c.id,
            c.author_id,
            c.parent_comment_id,
            c.content,
            c.created_at,
            c.edited_at,
            COALESCE(
                NULLIF(btrim(sp.display_name), ''),
                u.full_name
            ) AS author_name
        FROM public.community_post_comments c
        JOIN public.users u
            ON u.id = c.author_id
        LEFT JOIN public.student_profiles sp
            ON sp.user_id = c.author_id
        WHERE c.post_id = p_post_id
          AND c.parent_comment_id
              IS NOT DISTINCT FROM p_parent_comment_id
          AND c.deleted_at IS NULL
          AND c.moderation_status = 'active'
          AND public.community_interactions_can_view_comment(
              p_actor_id,
              p_post_id,
              c.id
          )
          AND (
              p_before_id IS NULL
              OR (c.created_at, c.id) <
                 (p_before_created_at, p_before_id)
          )
        ORDER BY c.created_at DESC, c.id DESC
        LIMIT (p_limit + 1)
    ),
    page AS (
        SELECT *
        FROM eligible
        ORDER BY created_at DESC, id DESC
        LIMIT p_limit
    )
    SELECT jsonb_build_object(
        'postId', p_post_id::TEXT,
        'comments', COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'commentId', c.id::TEXT,
                        'authorId', c.author_id::TEXT,
                        'authorName', c.author_name,
                        'parentCommentId',
                            c.parent_comment_id::TEXT,
                        'content', c.content,
                        'createdAt', c.created_at,
                        'editedAt', c.edited_at,
                        'isOwner',
                            c.author_id = p_actor_id,
                        'replyCount', (
                            SELECT COUNT(*)
                            FROM public.community_post_comments r
                            WHERE r.post_id = p_post_id
                              AND r.parent_comment_id = c.id
                              AND public.community_interactions_can_view_comment(
                                  p_actor_id,
                                  p_post_id,
                                  r.id
                              )
                        )
                    )
                    ORDER BY c.created_at DESC, c.id DESC
                )
                FROM page c
            ),
            '[]'::JSONB
        ),
        'hasMore',
            (SELECT COUNT(*) FROM eligible) > p_limit,
        'nextCursor',
            CASE
                WHEN (SELECT COUNT(*) FROM eligible) > p_limit
                THEN (
                    SELECT jsonb_build_object(
                        'createdAt', created_at,
                        'commentId', id::TEXT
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


-- =====================================================
-- EDIT PERSONAL COMMENT
-- =====================================================

CREATE FUNCTION public.community_interactions_update_comment(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_comment_id BIGINT,
    p_content TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_comment public.community_post_comments%ROWTYPE;
    v_now TIMESTAMPTZ;
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'comment'
    );

    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    PERFORM public.community_interactions_validate_comment(
        p_content
    );

    IF p_comment_id IS NULL OR p_comment_id <= 0 THEN
        RAISE EXCEPTION 'Invalid comment identifier.'
            USING ERRCODE = '22023';
    END IF;

    SELECT c.*
    INTO v_comment
    FROM public.community_post_comments c
    WHERE c.id = p_comment_id
      AND c.post_id = p_post_id
      AND c.author_id = p_actor_id
      AND c.deleted_at IS NULL
      AND c.moderation_status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comment unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    PERFORM public.community_interactions_require_parent(
        p_actor_id,
        p_post_id,
        v_comment.parent_comment_id
    );

    v_now := clock_timestamp();

    UPDATE public.community_post_comments
    SET content = btrim(p_content),
        updated_at = v_now,
        edited_at = v_now
    WHERE id = p_comment_id;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'commentId', p_comment_id::TEXT,
        'editedAt', v_now
    );
END;
$$;


-- =====================================================
-- SOFT DELETE PERSONAL COMMENT
-- =====================================================

CREATE FUNCTION public.community_interactions_delete_comment(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_comment_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_now TIMESTAMPTZ;
BEGIN
    PERFORM public.community_interactions_check_rate(
        p_actor_id,
        'comment'
    );

    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    IF p_comment_id IS NULL OR p_comment_id <= 0 THEN
        RAISE EXCEPTION 'Invalid comment identifier.'
            USING ERRCODE = '22023';
    END IF;

    v_now := clock_timestamp();

    UPDATE public.community_post_comments
    SET deleted_at = v_now,
        updated_at = v_now
    WHERE id = p_comment_id
      AND post_id = p_post_id
      AND author_id = p_actor_id
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comment unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'commentId', p_comment_id::TEXT,
        'deleted', TRUE,
        'summary',
            public.community_interactions_summary_internal(
                p_actor_id,
                p_post_id
            )
    );
END;
$$;


-- =====================================================
-- COMMENT FUNCTION PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.community_interactions_create_comment(
        BIGINT, BIGINT, TEXT, BIGINT
    ),
    public.community_interactions_list_comments(
        BIGINT, BIGINT, BIGINT, INTEGER,
        TIMESTAMPTZ, BIGINT
    ),
    public.community_interactions_update_comment(
        BIGINT, BIGINT, BIGINT, TEXT
    ),
    public.community_interactions_delete_comment(
        BIGINT, BIGINT, BIGINT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_interactions_create_comment(
        BIGINT, BIGINT, TEXT, BIGINT
    ),
    public.community_interactions_list_comments(
        BIGINT, BIGINT, BIGINT, INTEGER,
        TIMESTAMPTZ, BIGINT
    ),
    public.community_interactions_update_comment(
        BIGINT, BIGINT, BIGINT, TEXT
    ),
    public.community_interactions_delete_comment(
        BIGINT, BIGINT, BIGINT
    )
TO tulinkup_backend;

COMMIT;

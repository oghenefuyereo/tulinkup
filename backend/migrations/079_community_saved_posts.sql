BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE public.community_saved_posts (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    post_id BIGINT NOT NULL
        REFERENCES public.community_posts(id)
        ON DELETE CASCADE,

    saved_at TIMESTAMPTZ NOT NULL
        DEFAULT clock_timestamp(),

    PRIMARY KEY (user_id, post_id)
);

CREATE INDEX community_saved_posts_recent_idx
    ON public.community_saved_posts (
        user_id,
        saved_at DESC,
        post_id DESC
    );

CREATE INDEX community_saved_posts_post_idx
    ON public.community_saved_posts (post_id);

ALTER TABLE public.community_saved_posts
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES
    ON TABLE public.community_saved_posts
    FROM PUBLIC,
         anon,
         authenticated,
         service_role,
         tulinkup_backend;

COMMENT ON TABLE public.community_saved_posts IS
    'Private community bookmarks for eligible students and tutors.';


CREATE FUNCTION public.community_saved_posts_can_view(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.community_posts p
        WHERE p.id = p_post_id
          AND p.deleted_at IS NULL
          AND p.moderation_status = 'active'
          AND p.post_type IN (
              'text', 'question', 'resource', 'video'
          )
          AND public.community_posts_can_view(
              p_actor_id,
              p.author_id,
              p.visibility
          )
          AND (
              p.post_type <> 'video'
              OR EXISTS (
                  SELECT 1
                  FROM public.community_post_videos v
                  WHERE v.post_id = p.id
                    AND v.author_id = p.author_id
                    AND v.status = 'ready'
                    AND v.deleted_at IS NULL
              )
          )
    );
$function$;

CREATE FUNCTION public.community_saved_posts_set(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_saved BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    IF p_post_id IS NULL
       OR p_post_id <= 0
       OR p_saved IS NULL
    THEN
        RAISE EXCEPTION 'Invalid bookmark request'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    IF p_saved THEN

        PERFORM 1
        FROM public.community_posts p
        WHERE p.id = p_post_id
          AND p.deleted_at IS NULL
          AND p.moderation_status = 'active'
        FOR SHARE;

        IF NOT FOUND
           OR NOT public.community_saved_posts_can_view(
               p_actor_id, p_post_id
           )
        THEN
            RAISE EXCEPTION 'Post unavailable'
                USING ERRCODE = 'P0404';
        END IF;

        INSERT INTO public.community_saved_posts (
            user_id, post_id
        )
        VALUES (
            p_actor_id, p_post_id
        )
        ON CONFLICT (user_id, post_id)
        DO NOTHING;

    ELSE

        DELETE FROM public.community_saved_posts
        WHERE user_id = p_actor_id
          AND post_id = p_post_id;

    END IF;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'saved', p_saved
    );
END;
$function$;

CREATE FUNCTION public.community_saved_posts_status(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
    IF p_post_id IS NULL OR p_post_id <= 0 THEN
        RAISE EXCEPTION 'Invalid post identifier'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'read'
    );

    IF NOT public.community_saved_posts_can_view(
        p_actor_id, p_post_id
    ) THEN
        RAISE EXCEPTION 'Post unavailable'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'saved', EXISTS (
            SELECT 1
            FROM public.community_saved_posts s
            WHERE s.user_id = p_actor_id
              AND s.post_id = p_post_id
        )
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.community_saved_posts_can_view(BIGINT, BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_saved_posts_set(
        BIGINT, BIGINT, BOOLEAN
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_saved_posts_status(
        BIGINT, BIGINT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_saved_posts_set(
        BIGINT, BIGINT, BOOLEAN
    )
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_saved_posts_status(
        BIGINT, BIGINT
    )
TO tulinkup_backend;


-- Retrieve the authenticated user's private collection.

CREATE FUNCTION public.community_saved_posts_list(
    p_actor_id BIGINT,
    p_limit INTEGER DEFAULT 20,
    p_before_saved_at TIMESTAMPTZ DEFAULT NULL,
    p_before_id BIGINT DEFAULT NULL,
    p_post_type TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    IF p_limit IS NULL
       OR p_limit NOT BETWEEN 1 AND 20
       OR (
           p_post_type IS NOT NULL
           AND p_post_type NOT IN (
               'text', 'question', 'resource', 'video'
           )
       )
       OR (
           (p_before_saved_at IS NULL)
           <> (p_before_id IS NULL)
       )
       OR (
           p_before_id IS NOT NULL
           AND p_before_id <= 0
       )
    THEN
        RAISE EXCEPTION 'Invalid saved posts pagination'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'read'
    );

    WITH eligible AS (
        SELECT
            p.id,
            p.author_id,
            p.post_type,
            p.title,
            p.subject,
            p.resource_url,
            p.question_status,
            p.resolved_at,
            p.content,
            p.visibility,
            p.created_at,
            p.edited_at,
            s.saved_at,
            v.id AS video_id,
            v.duration_seconds,
            v.width,
            v.height,
            COALESCE(
                CASE
                    WHEN u.role = 'tutor'
                    THEN NULLIF(
                        btrim(tp.display_name), ''
                    )
                    ELSE NULLIF(
                        btrim(sp.display_name), ''
                    )
                END,
                u.full_name
            ) AS display_name

        FROM public.community_saved_posts s

        JOIN public.community_posts p
          ON p.id = s.post_id

        JOIN public.users u
          ON u.id = p.author_id

        LEFT JOIN public.student_profiles sp
          ON sp.user_id = p.author_id
         AND u.role = 'student'

        LEFT JOIN public.tutor_profiles tp
          ON tp.user_id = p.author_id
         AND u.role = 'tutor'

        LEFT JOIN public.community_post_videos v
          ON v.post_id = p.id
         AND v.author_id = p.author_id
         AND p.post_type = 'video'
         AND v.status = 'ready'
         AND v.deleted_at IS NULL

        WHERE s.user_id = p_actor_id

          AND (
              p_post_type IS NULL
              OR p.post_type = p_post_type
          )

          AND (
              p_before_saved_at IS NULL
              OR (s.saved_at, p.id)
                 < (p_before_saved_at, p_before_id)
          )

          AND public.community_saved_posts_can_view(
              p_actor_id, p.id
          )

        ORDER BY s.saved_at DESC, p.id DESC

        LIMIT (p_limit + 1)
    ),

    page AS (
        SELECT *
        FROM eligible
        ORDER BY saved_at DESC, id DESC
        LIMIT p_limit
    )

    SELECT jsonb_build_object(
        'posts',
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'postId', id::TEXT,
                        'authorId', author_id::TEXT,
                        'authorName', display_name,
                        'postType', post_type,
                        'title', title,
                        'subject', subject,
                        'resourceUrl', resource_url,
                        'questionStatus', question_status,
                        'resolvedAt', resolved_at,
                        'acceptedAnswerId',
                            CASE
                                WHEN post_type = 'question'
                                THEN public.community_questions_visible_answer(
                                    p_actor_id, id
                                )::TEXT
                                ELSE NULL
                            END,
                        'content', content,
                        'visibility', visibility,
                        'createdAt', created_at,
                        'editedAt', edited_at,
                        'savedAt', saved_at,
                        'saved', TRUE,
                        'isOwner', author_id = p_actor_id
                    )
                    ||
                    CASE
                        WHEN post_type = 'video'
                        THEN jsonb_build_object(
                            'video', jsonb_build_object(
                                'videoId', video_id::TEXT,
                                'durationSeconds',
                                    duration_seconds,
                                'width', width,
                                'height', height
                            )
                        )
                        ELSE '{}'::JSONB
                    END
                    ORDER BY saved_at DESC, id DESC
                )
                FROM page
            ),
            '[]'::JSONB
        ),

        'hasMore',
        (SELECT COUNT(*) FROM eligible) > p_limit,

        'nextCursor',
        CASE
            WHEN (
                SELECT COUNT(*) FROM eligible
            ) > p_limit
            THEN (
                SELECT jsonb_build_object(
                    'savedAt', saved_at,
                    'postId', id::TEXT
                )
                FROM page
                ORDER BY saved_at ASC, id ASC
                LIMIT 1
            )
            ELSE NULL
        END
    )
    INTO v_result;

    RETURN v_result;
END;
$function$;


-- Check bookmark status for multiple visible posts.
-- Inaccessible posts are omitted from the response.

CREATE FUNCTION public.community_saved_posts_batch_status(
    p_actor_id BIGINT,
    p_post_ids BIGINT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
    v_result JSONB;
BEGIN
    IF p_post_ids IS NULL
       OR cardinality(p_post_ids) NOT BETWEEN 1 AND 50
       OR EXISTS (
           SELECT 1
           FROM unnest(p_post_ids) AS item(post_id)
           WHERE item.post_id IS NULL
              OR item.post_id <= 0
       )
    THEN
        RAISE EXCEPTION 'Invalid bookmark identifiers'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'read'
    );

    SELECT jsonb_build_object(
        'statuses',
        COALESCE(
            jsonb_object_agg(
                requested.post_id::TEXT,
                EXISTS (
                    SELECT 1
                    FROM public.community_saved_posts s
                    WHERE s.user_id = p_actor_id
                      AND s.post_id = requested.post_id
                )
            ),
            '{}'::JSONB
        )
    )
    INTO v_result

    FROM (
        SELECT DISTINCT item.post_id
        FROM unnest(p_post_ids) AS item(post_id)
    ) requested

    WHERE public.community_saved_posts_can_view(
        p_actor_id, requested.post_id
    );

    RETURN v_result;
END;
$function$;


-- Restrict collection retrieval to the backend.

REVOKE ALL ON FUNCTION
    public.community_saved_posts_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, TEXT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_saved_posts_batch_status(
        BIGINT, BIGINT[]
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_saved_posts_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, TEXT
    )
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_saved_posts_batch_status(
        BIGINT, BIGINT[]
    )
TO tulinkup_backend;

COMMIT;

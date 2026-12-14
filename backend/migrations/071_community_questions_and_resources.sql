-- Community questions and educational resources.
-- Preserve existing educational text posts.

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.community_posts
    DROP CONSTRAINT community_posts_post_type_check;

ALTER TABLE public.community_posts
    ADD COLUMN title TEXT,
    ADD COLUMN subject TEXT,
    ADD COLUMN resource_url TEXT,
    ADD COLUMN question_status TEXT,
    ADD COLUMN accepted_answer_id BIGINT,
    ADD COLUMN resolved_at TIMESTAMPTZ;

ALTER TABLE public.community_posts
    ADD CONSTRAINT community_posts_post_type_check
    CHECK (
        post_type IN ('text', 'question', 'resource')
    ),

    ADD CONSTRAINT community_posts_title_check
    CHECK (
        title IS NULL
        OR (
            char_length(title) BETWEEN 1 AND 200
            AND title ~ '[^[:space:]]'
        )
    ),

    ADD CONSTRAINT community_posts_subject_check
    CHECK (
        subject IS NULL
        OR (
            char_length(subject) BETWEEN 1 AND 100
            AND subject ~ '[^[:space:]]'
        )
    ),

    ADD CONSTRAINT community_posts_resource_url_check
    CHECK (
        resource_url IS NULL
        OR (
            char_length(resource_url) BETWEEN 9 AND 2048
            AND resource_url ~ '^https://[^[:space:]]+$'
        )
    ),

    ADD CONSTRAINT community_posts_question_status_check
    CHECK (
        question_status IS NULL
        OR question_status IN ('open', 'resolved')
    ),

    ADD CONSTRAINT community_posts_content_type_check
    CHECK (
        (
            post_type = 'text'
            AND title IS NULL
            AND subject IS NULL
            AND resource_url IS NULL
            AND question_status IS NULL
            AND accepted_answer_id IS NULL
            AND resolved_at IS NULL
        )
        OR
        (
            post_type = 'question'
            AND title IS NOT NULL
            AND subject IS NOT NULL
            AND resource_url IS NULL
            AND question_status IS NOT NULL
            AND (
                (
                    question_status = 'open'
                    AND resolved_at IS NULL
                    AND accepted_answer_id IS NULL
                )
                OR
                (
                    question_status = 'resolved'
                    AND resolved_at IS NOT NULL
                    AND resolved_at >= created_at
                )
            )
        )
        OR
        (
            post_type = 'resource'
            AND title IS NOT NULL
            AND subject IS NOT NULL
            AND resource_url IS NOT NULL
            AND question_status IS NULL
            AND accepted_answer_id IS NULL
            AND resolved_at IS NULL
        )
    ),

    ADD CONSTRAINT community_posts_accepted_answer_fk
    FOREIGN KEY (id, accepted_answer_id)
    REFERENCES public.community_post_comments(post_id, id)
    ON DELETE SET NULL (accepted_answer_id);

CREATE INDEX community_posts_content_type_feed_idx
    ON public.community_posts (
        post_type,
        created_at DESC,
        id DESC
    )
    WHERE deleted_at IS NULL
      AND moderation_status = 'active';

CREATE INDEX community_posts_open_questions_idx
    ON public.community_posts (
        created_at DESC,
        id DESC
    )
    WHERE post_type = 'question'
      AND question_status = 'open'
      AND deleted_at IS NULL
      AND moderation_status = 'active';

CREATE INDEX community_posts_accepted_answer_idx
    ON public.community_posts (accepted_answer_id)
    WHERE accepted_answer_id IS NOT NULL;

-- Preserve existing table-level access restrictions.

REVOKE ALL ON TABLE public.community_posts
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;


-- Validate educational content.

CREATE FUNCTION public.community_posts_validate_educational_content(
    p_post_type TEXT,
    p_title TEXT,
    p_content TEXT,
    p_subject TEXT,
    p_resource_url TEXT,
    p_visibility TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM public.community_posts_validate(
        p_content,
        p_visibility
    );

    IF p_post_type IS NULL
       OR p_post_type NOT IN ('text', 'question', 'resource')
    THEN
        RAISE EXCEPTION 'Invalid post type.'
            USING ERRCODE = '22023';
    END IF;

    IF p_post_type = 'text' THEN
        IF p_title IS NOT NULL
           OR p_subject IS NOT NULL
           OR p_resource_url IS NOT NULL
        THEN
            RAISE EXCEPTION 'Unexpected educational fields.'
                USING ERRCODE = '22023';
        END IF;

        RETURN;
    END IF;

    IF p_title IS NULL
       OR char_length(p_title) NOT BETWEEN 1 AND 200
       OR p_title !~ '[^[:space:]]'
    THEN
        RAISE EXCEPTION 'Invalid title.'
            USING ERRCODE = '22023';
    END IF;

    IF p_subject IS NULL
       OR char_length(p_subject) NOT BETWEEN 1 AND 100
       OR p_subject !~ '[^[:space:]]'
    THEN
        RAISE EXCEPTION 'Invalid subject.'
            USING ERRCODE = '22023';
    END IF;

    IF p_post_type = 'question' THEN
        IF p_resource_url IS NOT NULL THEN
            RAISE EXCEPTION 'Unexpected resource URL.'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        IF p_resource_url IS NULL
           OR char_length(p_resource_url) > 2048
           OR p_resource_url !~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]]*)?$'
           OR p_resource_url ~ '[[:cntrl:]]'
           OR strpos(p_resource_url, chr(92)) > 0
        THEN
            RAISE EXCEPTION 'Invalid HTTPS resource URL.'
                USING ERRCODE = '22023';
        END IF;
    END IF;
END;
$$;

-- Return an accepted answer only when the viewer
-- is currently permitted to see it.

CREATE FUNCTION public.community_questions_visible_answer(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT c.id
    FROM public.community_posts p
    JOIN public.community_post_comments c
      ON c.post_id = p.id
     AND c.id = p.accepted_answer_id
    WHERE p.id = p_post_id
      AND p.post_type = 'question'
      AND p.question_status = 'resolved'
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
      AND c.parent_comment_id IS NULL
      AND public.community_posts_can_view(
          p_actor_id,
          p.author_id,
          p.visibility
      )
      AND public.community_interactions_can_view_comment(
          p_actor_id,
          p.id,
          c.id
      )
      AND public.community_interactions_can_view_comment(
          p.author_id,
          p.id,
          c.id
      );
$$;

-- Resolve or reopen a question.
-- Only its author may perform this operation.

CREATE FUNCTION public.community_questions_set_resolution(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_status TEXT,
    p_answer_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_post public.community_posts%ROWTYPE;
BEGIN
    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'write'
    );

    IF p_status IS NULL
       OR p_status NOT IN ('open', 'resolved')
       OR p_post_id IS NULL
       OR p_post_id <= 0
       OR (p_answer_id IS NOT NULL AND p_answer_id <= 0)
       OR (p_status = 'open' AND p_answer_id IS NOT NULL)
    THEN
        RAISE EXCEPTION 'Invalid question resolution.'
            USING ERRCODE = '22023';
    END IF;

    SELECT p.*
    INTO v_post
    FROM public.community_posts p
    WHERE p.id = p_post_id
      AND p.author_id = p_actor_id
      AND p.post_type = 'question'
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question unavailable.'
            USING ERRCODE = 'P0404';
    END IF;

    IF p_answer_id IS NOT NULL THEN
        PERFORM public.community_interactions_require_parent(
            p_actor_id,
            p_post_id,
            p_answer_id
        );
    END IF;

    UPDATE public.community_posts
    SET question_status = p_status,
        accepted_answer_id = p_answer_id,
        resolved_at = CASE
            WHEN p_status = 'resolved' THEN NOW()
            ELSE NULL
        END,
        updated_at = NOW()
    WHERE id = p_post_id
    RETURNING * INTO v_post;

    RETURN jsonb_build_object(
        'postId', v_post.id::TEXT,
        'questionStatus', v_post.question_status,
        'acceptedAnswerId',
            public.community_questions_visible_answer(
                p_actor_id,
                v_post.id
            )::TEXT,
        'resolvedAt', v_post.resolved_at
    );
END;
$$;

-- Restrict internal functions.

REVOKE ALL ON FUNCTION
    public.community_posts_validate_educational_content(
        TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
    ),
    public.community_questions_visible_answer(
        BIGINT, BIGINT
    ),
    public.community_questions_set_resolution(
        BIGINT, BIGINT, TEXT, BIGINT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_questions_set_resolution(
        BIGINT, BIGINT, TEXT, BIGINT
    )
TO tulinkup_backend;



-- Versioned educational post operations.

CREATE FUNCTION public.community_posts_create_v2(
    p_actor_id BIGINT,
    p_content TEXT,
    p_visibility TEXT,
    p_post_type TEXT,
    p_title TEXT,
    p_subject TEXT,
    p_resource_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_post public.community_posts%ROWTYPE;
BEGIN
    PERFORM public.community_posts_validate_educational_content(
        p_post_type,
        p_title,
        p_content,
        p_subject,
        p_resource_url,
        p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    INSERT INTO public.community_posts (
        author_id,
        content,
        visibility,
        post_type,
        title,
        subject,
        resource_url,
        question_status
    )
    VALUES (
        p_actor_id,
        btrim(p_content),
        p_visibility,
        p_post_type,
        btrim(p_title),
        btrim(p_subject),
        p_resource_url,
        CASE
            WHEN p_post_type = 'question' THEN 'open'
            ELSE NULL
        END
    )
    RETURNING * INTO v_post;

    RETURN jsonb_build_object(
        'postId', v_post.id::text,
        'createdAt', v_post.created_at,
        'visibility', v_post.visibility
    );
END;
$$;

CREATE FUNCTION public.community_posts_update_v2(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_content TEXT,
    p_visibility TEXT,
    p_post_type TEXT,
    p_title TEXT,
    p_subject TEXT,
    p_resource_url TEXT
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

    PERFORM public.community_posts_validate_educational_content(
        p_post_type,
        p_title,
        p_content,
        p_subject,
        p_resource_url,
        p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id, 'write'
    );

    UPDATE public.community_posts
    SET
        content = btrim(p_content),
        visibility = p_visibility,
        title = btrim(p_title),
        subject = btrim(p_subject),
        resource_url = p_resource_url,
        updated_at = clock_timestamp(),
        edited_at = clock_timestamp()

    WHERE id = p_post_id
      AND author_id = p_actor_id
      AND post_type = p_post_type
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

CREATE FUNCTION public.community_posts_list_v2(
    p_actor_id BIGINT,
    p_limit INTEGER DEFAULT 20,
    p_before_created_at TIMESTAMPTZ DEFAULT NULL,
    p_before_id BIGINT DEFAULT NULL,
    p_author_id BIGINT DEFAULT NULL,
    p_post_type TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_result JSONB;
BEGIN
    IF (
        p_post_type IS NOT NULL
        AND p_post_type NOT IN (
            'text', 'question', 'resource'
        )
    )
       OR p_limit IS NULL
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
            p.title,
            p.subject,
            p.resource_url,
            p.question_status,
            p.resolved_at,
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
              p_post_type IS NULL
              OR p.post_type = p_post_type
          )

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
                        'title', title,
                        'subject', subject,
                        'resourceUrl', resource_url,
                        'questionStatus', question_status,
                        'resolvedAt', resolved_at,
                        'acceptedAnswerId',
                            public.community_questions_visible_answer(
                                p_actor_id,
                                id
                            )::TEXT,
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

-- Preserve legacy text-post compatibility.

CREATE OR REPLACE FUNCTION public.community_posts_list(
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
          AND p.post_type = 'text'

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

CREATE OR REPLACE FUNCTION public.community_posts_update(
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
      AND post_type = 'text'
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


REVOKE ALL ON FUNCTION
    public.community_posts_create_v2(
        BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
    ),
    public.community_posts_update_v2(
        BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
    ),
    public.community_posts_list_v2(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT, TEXT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_posts_create_v2(
        BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
    ),
    public.community_posts_update_v2(
        BIGINT, BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
    ),
    public.community_posts_list_v2(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT, TEXT
    )
TO tulinkup_backend;

COMMIT;

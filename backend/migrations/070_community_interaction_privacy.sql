-- Community historical interaction privacy
-- Preserve records while enforcing current access.

BEGIN;


CREATE FUNCTION public.community_interactions_can_view_participant(
    p_actor_id BIGINT,
    p_post_id BIGINT,
    p_participant_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT
        public.community_interactions_can_view_author(
            p_actor_id,
            p_participant_id
        )
        AND EXISTS (
            SELECT 1
            FROM public.community_posts p
            WHERE p.id = p_post_id
              AND p.deleted_at IS NULL
              AND p.moderation_status = 'active'
              AND public.community_posts_can_view(
                  p_actor_id,
                  p.author_id,
                  p.visibility
              )
              AND public.community_posts_can_view(
                  p_participant_id,
                  p.author_id,
                  p.visibility
              )
        );
$$;

REVOKE ALL ON FUNCTION
    public.community_interactions_can_view_participant(
        BIGINT, BIGINT, BIGINT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;


CREATE OR REPLACE FUNCTION public.community_interactions_require_parent(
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

    IF public.community_interactions_can_view_participant(
                p_actor_id,
                p_post_id,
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

CREATE OR REPLACE FUNCTION public.community_interactions_can_view_comment(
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
          AND public.community_interactions_can_view_participant(
                p_actor_id,
                p_post_id,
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
                    AND public.community_interactions_can_view_participant(
                p_actor_id,
                p_post_id,
                parent.author_id
            )
              )
          )
    );
$$;

CREATE OR REPLACE FUNCTION public.community_interactions_summary_internal(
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
          AND public.community_interactions_can_view_participant(
                p_actor_id,
                p_post_id,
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


REVOKE ALL ON FUNCTION
    public.community_interactions_require_parent(
        BIGINT, BIGINT, BIGINT
    ),
    public.community_interactions_can_view_comment(
        BIGINT, BIGINT, BIGINT
    ),
    public.community_interactions_summary_internal(
        BIGINT, BIGINT
    )
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

COMMIT;

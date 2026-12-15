BEGIN;

CREATE FUNCTION public.community_posts_count_v1(
    p_actor_id BIGINT,
    p_author_id BIGINT,
    p_include_educational BOOLEAN,
    p_include_video BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_count BIGINT;
BEGIN
    IF p_actor_id IS NULL
       OR p_actor_id <= 0
       OR p_author_id IS NULL
       OR p_author_id <= 0
    THEN
        RAISE EXCEPTION 'Invalid account identifier'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'read'
    );

    SELECT COUNT(*)
    INTO v_count
    FROM public.community_posts p
    WHERE p.author_id = p_author_id
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
      AND (
          p.post_type = 'text'
          OR (
              p_include_educational IS TRUE
              AND p.post_type IN ('question', 'resource')
          )
          OR (
              p_include_educational IS TRUE
              AND p_include_video IS TRUE
              AND p.post_type = 'video'
              AND EXISTS (
                  SELECT 1
                  FROM public.community_post_videos v
                  WHERE v.post_id = p.id
                    AND v.author_id = p.author_id
                    AND v.status = 'ready'
              )
          )
      )
      AND public.community_posts_can_view(
          p_actor_id,
          p.author_id,
          p.visibility
      );

    RETURN jsonb_build_object('count', v_count);
END;
$$;

REVOKE ALL
ON FUNCTION public.community_posts_count_v1(
    BIGINT, BIGINT, BOOLEAN, BOOLEAN
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE
ON FUNCTION public.community_posts_count_v1(
    BIGINT, BIGINT, BOOLEAN, BOOLEAN
)
TO tulinkup_backend;

COMMIT;

BEGIN;

CREATE FUNCTION public.community_videos_fail_provider(
    p_upload_id TEXT,
    p_asset_id TEXT,
    p_failure_code TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    IF (
        p_upload_id IS NULL
        AND p_asset_id IS NULL
    )
    OR (
        p_upload_id IS NOT NULL
        AND p_upload_id !~ '^[A-Za-z0-9_-]{1,255}$'
    )
    OR (
        p_asset_id IS NOT NULL
        AND p_asset_id !~ '^[A-Za-z0-9_-]{1,255}$'
    )
    THEN
        RAISE EXCEPTION 'Invalid provider identifiers'
            USING ERRCODE = '22023';
    END IF;

    IF p_failure_code IS NULL
       OR p_failure_code NOT IN (
           'provider_upload_failed',
           'provider_upload_cancelled',
           'provider_upload_timed_out',
           'provider_asset_failed'
       )
    THEN
        RAISE EXCEPTION 'Invalid provider failure code'
            USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_video
    FROM public.community_post_videos
    WHERE provider = 'mux'
      AND (
          p_upload_id IS NULL
          OR provider_upload_id = p_upload_id
      )
      AND (
          p_asset_id IS NULL
          OR provider_asset_id = p_asset_id
      )
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    -- Reuse existing failure and cleanup infrastructure.
    -- Ready and terminal states are not overwritten by
    -- duplicate or out-of-order failure notifications.

    PERFORM public.community_videos_mark_failed(
        v_video.id,
        p_failure_code
    );

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_videos_fail_provider(TEXT, TEXT, TEXT)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.community_videos_fail_provider(TEXT, TEXT, TEXT)
TO tulinkup_backend;

COMMIT;

-- TuLinkUp community educational videos.
-- Mux manages video processing and streaming.
-- Supabase manages ownership, metadata and access.

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE public.community_post_videos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    author_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    post_id BIGINT UNIQUE
        REFERENCES public.community_posts(id)
        ON DELETE RESTRICT,

    provider TEXT NOT NULL DEFAULT 'mux'
        CHECK (provider = 'mux'),

    provider_upload_id TEXT UNIQUE,
    provider_asset_id TEXT UNIQUE,
    provider_playback_id TEXT UNIQUE,

    status TEXT NOT NULL DEFAULT 'reserved'
        CHECK (
            status IN (
                'reserved',
                'uploading',
                'processing',
                'ready',
                'failed',
                'expired',
                'deleted'
            )
        ),

    original_size_bytes BIGINT NOT NULL
        CHECK (
            original_size_bytes
            BETWEEN 1 AND 104857600
        ),

    duration_seconds NUMERIC(10,3),

    width INTEGER,
    height INTEGER,

    failure_code TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL
        DEFAULT (NOW() + INTERVAL '1 hour'),

    ready_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,

    CHECK (
        duration_seconds IS NULL
        OR duration_seconds > 0
    ),

    CHECK (width IS NULL OR width > 0),
    CHECK (height IS NULL OR height > 0),

    CHECK (updated_at >= created_at),
    CHECK (expires_at > created_at),

    CHECK (
        status <> 'ready'
        OR (
            provider_asset_id IS NOT NULL
            AND provider_playback_id IS NOT NULL
            AND duration_seconds IS NOT NULL
            AND duration_seconds <= 180
            AND width IS NOT NULL
            AND height IS NOT NULL
            AND ready_at IS NOT NULL
        )
    ),

    CHECK (
        (status = 'deleted')
        = (deleted_at IS NOT NULL)
    )
);

CREATE INDEX community_post_videos_author_idx
    ON public.community_post_videos (
        author_id,
        created_at DESC
    );

CREATE INDEX community_post_videos_pending_idx
    ON public.community_post_videos (expires_at)
    WHERE status IN (
        'reserved',
        'uploading',
        'processing'
    );

CREATE TABLE public.community_video_upload_limits (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    upload_date DATE NOT NULL,

    upload_count INTEGER NOT NULL
        CHECK (upload_count BETWEEN 1 AND 3),

    PRIMARY KEY (user_id, upload_date)
);

CREATE TABLE public.community_video_webhook_events (
    provider TEXT NOT NULL DEFAULT 'mux'
        CHECK (provider = 'mux'),

    event_id TEXT NOT NULL,

    event_type TEXT NOT NULL,

    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    processed_at TIMESTAMPTZ,

    PRIMARY KEY (provider, event_id)
);

CREATE TABLE public.community_video_cleanup_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    provider TEXT NOT NULL DEFAULT 'mux'
        CHECK (provider = 'mux'),

    resource_type TEXT NOT NULL
        CHECK (resource_type IN ('upload', 'asset')),

    resource_id TEXT NOT NULL,

    attempts INTEGER NOT NULL DEFAULT 0
        CHECK (attempts >= 0),

    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    completed_at TIMESTAMPTZ,

    UNIQUE (provider, resource_type, resource_id)
);

CREATE INDEX community_video_cleanup_pending_idx
    ON public.community_video_cleanup_queue (
        next_attempt_at
    )
    WHERE completed_at IS NULL;

ALTER TABLE public.community_post_videos
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_video_upload_limits
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_video_webhook_events
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.community_video_cleanup_queue
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.community_post_videos,
    public.community_video_upload_limits,
    public.community_video_webhook_events,
    public.community_video_cleanup_queue
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;


-- =====================================================
-- SECURE VIDEO UPLOAD RESERVATIONS
-- =====================================================

CREATE FUNCTION public.community_videos_reserve(
    p_actor_id BIGINT,
    p_original_size_bytes BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
    v_upload_date DATE;
    v_upload_count INTEGER;
BEGIN
    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'write'
    );

    IF p_original_size_bytes IS NULL
       OR p_original_size_bytes NOT BETWEEN 1 AND 104857600
    THEN
        RAISE EXCEPTION 'Invalid video file size'
            USING ERRCODE = '22023';
    END IF;

    v_upload_date :=
        (clock_timestamp() AT TIME ZONE 'UTC')::DATE;

    INSERT INTO public.community_video_upload_limits
        AS limits (
            user_id,
            upload_date,
            upload_count
        )
    VALUES (
        p_actor_id,
        v_upload_date,
        1
    )
    ON CONFLICT (user_id, upload_date)
    DO UPDATE SET
        upload_count = limits.upload_count + 1
    WHERE limits.upload_count < 3
    RETURNING upload_count INTO v_upload_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Daily video upload limit exceeded'
            USING ERRCODE = 'P0429';
    END IF;

    INSERT INTO public.community_post_videos (
        author_id,
        original_size_bytes
    )
    VALUES (
        p_actor_id,
        p_original_size_bytes
    )
    RETURNING * INTO v_video;

    RETURN jsonb_build_object(
        'videoId', v_video.id::TEXT,
        'status', v_video.status,
        'expiresAt', v_video.expires_at,
        'remainingUploads', 3 - v_upload_count
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_videos_reserve(BIGINT, BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_reserve(BIGINT, BIGINT)
TO tulinkup_backend;


-- =====================================================
-- VIDEO UPLOAD AND PROCESSING STATUS
-- =====================================================

CREATE FUNCTION public.community_videos_attach_upload(
    p_actor_id BIGINT,
    p_video_id UUID,
    p_upload_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    PERFORM public.community_posts_require_actor(
        p_actor_id
    );

    IF p_upload_id IS NULL
       OR p_upload_id !~ '^[A-Za-z0-9_-]{1,255}$'
    THEN
        RAISE EXCEPTION 'Invalid provider upload ID'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.community_post_videos
    SET provider_upload_id = p_upload_id,
        status = 'uploading',
        updated_at = clock_timestamp()
    WHERE id = p_video_id
      AND author_id = p_actor_id
      AND status = 'reserved'
      AND expires_at > clock_timestamp()
    RETURNING * INTO v_video;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Video reservation unavailable'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'videoId', v_video.id::TEXT,
        'status', v_video.status
    );
END;
$$;


CREATE FUNCTION public.community_videos_mark_processing(
    p_upload_id TEXT,
    p_asset_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_upload_id IS NULL
       OR p_upload_id !~ '^[A-Za-z0-9_-]{1,255}$'
       OR p_asset_id IS NULL
       OR p_asset_id !~ '^[A-Za-z0-9_-]{1,255}$'
    THEN
        RAISE EXCEPTION 'Invalid provider identifiers'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.community_post_videos
    SET provider_asset_id = p_asset_id,
        status = 'processing',
        updated_at = clock_timestamp()
    WHERE provider_upload_id = p_upload_id
      AND status = 'uploading'
      AND provider_asset_id IS NULL;

    IF FOUND THEN
        RETURN TRUE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.community_post_videos
        WHERE provider_upload_id = p_upload_id
          AND provider_asset_id = p_asset_id
          AND status IN ('processing', 'ready')
    );
END;
$$;


CREATE FUNCTION public.community_videos_mark_ready(
    p_asset_id TEXT,
    p_playback_id TEXT,
    p_duration_seconds NUMERIC,
    p_width INTEGER,
    p_height INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    IF p_asset_id IS NULL
       OR p_asset_id !~ '^[A-Za-z0-9_-]{1,255}$'
    THEN
        RAISE EXCEPTION 'Invalid provider asset ID'
            USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_video
    FROM public.community_post_videos
    WHERE provider_asset_id = p_asset_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'available', FALSE
        );
    END IF;

    IF v_video.status <> 'processing' THEN
        RETURN jsonb_build_object(
            'available', TRUE,
            'videoId', v_video.id::TEXT,
            'status', v_video.status
        );
    END IF;

    IF p_playback_id IS NULL
       OR p_playback_id !~ '^[A-Za-z0-9_-]{1,255}$'
       OR p_duration_seconds IS NULL
       OR NOT (
           p_duration_seconds > 0
           AND p_duration_seconds <= 180
       )
       OR p_width IS NULL
       OR p_height IS NULL
       OR p_width <= 0
       OR p_height <= 0
       OR LEAST(p_width, p_height) > 720
       OR GREATEST(p_width, p_height) > 1280
    THEN
        UPDATE public.community_post_videos
        SET status = 'failed',
            failure_code = 'video_requirements_not_met',
            updated_at = clock_timestamp()
        WHERE id = v_video.id;

        INSERT INTO public.community_video_cleanup_queue (
            provider,
            resource_type,
            resource_id
        )
        VALUES ('mux', 'asset', p_asset_id)
        ON CONFLICT (
            provider,
            resource_type,
            resource_id
        ) DO NOTHING;

        RETURN jsonb_build_object(
            'available', TRUE,
            'videoId', v_video.id::TEXT,
            'status', 'failed'
        );
    END IF;

    UPDATE public.community_post_videos
    SET provider_playback_id = p_playback_id,
        duration_seconds = p_duration_seconds,
        width = p_width,
        height = p_height,
        status = 'ready',
        ready_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE id = v_video.id;

    RETURN jsonb_build_object(
        'available', TRUE,
        'videoId', v_video.id::TEXT,
        'status', 'ready'
    );
END;
$$;


-- Restrict provider operations to the trusted backend.

REVOKE ALL ON FUNCTION
    public.community_videos_attach_upload(
        BIGINT, UUID, TEXT
    ),
    public.community_videos_mark_processing(
        TEXT, TEXT
    ),
    public.community_videos_mark_ready(
        TEXT, TEXT, NUMERIC, INTEGER, INTEGER
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_attach_upload(
        BIGINT, UUID, TEXT
    ),
    public.community_videos_mark_processing(
        TEXT, TEXT
    ),
    public.community_videos_mark_ready(
        TEXT, TEXT, NUMERIC, INTEGER, INTEGER
    )
TO tulinkup_backend;


-- =====================================================
-- ENABLE VIDEO POST TYPE
-- =====================================================

ALTER TABLE public.community_posts
    DROP CONSTRAINT community_posts_post_type_check,
    DROP CONSTRAINT community_posts_content_type_check;

ALTER TABLE public.community_posts
    ADD CONSTRAINT community_posts_post_type_check
    CHECK (
        post_type IN (
            'text', 'question', 'resource', 'video'
        )
    );

ALTER TABLE public.community_posts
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

        OR
        (
            post_type = 'video'
            AND title IS NULL
            AND subject IS NULL
            AND resource_url IS NULL
            AND question_status IS NULL
            AND accepted_answer_id IS NULL
            AND resolved_at IS NULL
        )
    );


-- =====================================================
-- SECURE VIDEO PUBLISHING
-- =====================================================

CREATE FUNCTION public.community_videos_publish(
    p_actor_id BIGINT,
    p_video_id UUID,
    p_content TEXT,
    p_visibility TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
    v_post public.community_posts%ROWTYPE;
BEGIN
    PERFORM public.community_posts_validate(
        p_content,
        p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'write'
    );

    SELECT *
    INTO v_video
    FROM public.community_post_videos
    WHERE id = p_video_id
      AND author_id = p_actor_id
      AND status = 'ready'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Video unavailable'
            USING ERRCODE = 'P0404';
    END IF;

    IF v_video.post_id IS NOT NULL THEN
        RAISE EXCEPTION 'Video already published'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.community_posts (
        author_id,
        post_type,
        content,
        visibility
    )
    VALUES (
        p_actor_id,
        'video',
        btrim(p_content),
        p_visibility
    )
    RETURNING * INTO v_post;

    UPDATE public.community_post_videos
    SET post_id = v_post.id,
        updated_at = clock_timestamp()
    WHERE id = v_video.id;

    RETURN jsonb_build_object(
        'postId', v_post.id::TEXT,
        'videoId', v_video.id::TEXT,
        'postType', 'video',
        'visibility', v_post.visibility,
        'createdAt', v_post.created_at
    );
END;
$$;


-- =====================================================
-- SECURE PLAYBACK AUTHORIZATION
-- =====================================================

CREATE FUNCTION public.community_videos_authorize_playback(
    p_actor_id BIGINT,
    p_post_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'read'
    );

    PERFORM public.community_interactions_require_post(
        p_actor_id,
        p_post_id
    );

    SELECT v.*
    INTO v_video
    FROM public.community_post_videos v
    JOIN public.community_posts p
        ON p.id = v.post_id
       AND p.author_id = v.author_id
    WHERE v.post_id = p_post_id
      AND v.status = 'ready'
      AND p.post_type = 'video'
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
    FOR SHARE OF v;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Video unavailable'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'postId', p_post_id::TEXT,
        'videoId', v_video.id::TEXT,
        'playbackId', v_video.provider_playback_id,
        'durationSeconds', v_video.duration_seconds,
        'width', v_video.width,
        'height', v_video.height
    );
END;
$$;


REVOKE ALL ON FUNCTION
    public.community_videos_publish(
        BIGINT, UUID, TEXT, TEXT
    ),
    public.community_videos_authorize_playback(
        BIGINT, BIGINT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_publish(
        BIGINT, UUID, TEXT, TEXT
    ),
    public.community_videos_authorize_playback(
        BIGINT, BIGINT
    )
TO tulinkup_backend;


-- =====================================================
-- EDUCATIONAL VIDEO FEED
-- =====================================================

CREATE FUNCTION public.community_videos_list(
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
        RAISE EXCEPTION 'Invalid video feed pagination'
            USING ERRCODE = '22023';
    END IF;

    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'read'
    );

    WITH eligible AS (
        SELECT
            p.id,
            p.author_id,
            p.content,
            p.visibility,
            p.created_at,
            p.edited_at,
            v.id AS video_id,
            v.duration_seconds,
            v.width,
            v.height,
            COALESCE(
                NULLIF(btrim(sp.display_name), ''),
                u.full_name
            ) AS display_name

        FROM public.community_posts p

        JOIN public.community_post_videos v
          ON v.post_id = p.id
         AND v.author_id = p.author_id

        JOIN public.users u
          ON u.id = p.author_id

        LEFT JOIN public.student_profiles sp
          ON sp.user_id = p.author_id

        WHERE p.post_type = 'video'
          AND p.deleted_at IS NULL
          AND p.moderation_status = 'active'
          AND v.status = 'ready'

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
                        'postId', id::TEXT,
                        'authorId', author_id::TEXT,
                        'authorName', display_name,
                        'postType', 'video',
                        'content', content,
                        'visibility', visibility,
                        'createdAt', created_at,
                        'editedAt', edited_at,
                        'isOwner', author_id = p_actor_id,
                        'video', jsonb_build_object(
                            'videoId', video_id::TEXT,
                            'durationSeconds', duration_seconds,
                            'width', width,
                            'height', height
                        )
                    )
                    ORDER BY created_at DESC, id DESC
                )
                FROM page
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
                    'postId', id::TEXT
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
-- EDIT VIDEO CAPTION AND VISIBILITY
-- =====================================================

CREATE FUNCTION public.community_videos_update(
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
        p_content,
        p_visibility
    );

    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'write'
    );

    UPDATE public.community_posts p
    SET content = btrim(p_content),
        visibility = p_visibility,
        updated_at = clock_timestamp(),
        edited_at = clock_timestamp()
    WHERE p.id = p_post_id
      AND p.author_id = p_actor_id
      AND p.post_type = 'video'
      AND p.deleted_at IS NULL
      AND p.moderation_status = 'active'
      AND EXISTS (
          SELECT 1
          FROM public.community_post_videos v
          WHERE v.post_id = p.id
            AND v.author_id = p_actor_id
            AND v.status = 'ready'
      )
    RETURNING p.* INTO v_post;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'available', FALSE
        );
    END IF;

    RETURN jsonb_build_object(
        'available', TRUE,
        'postId', v_post.id::TEXT,
        'editedAt', v_post.edited_at,
        'visibility', v_post.visibility
    );
END;
$$;


-- =====================================================
-- AUTOMATIC VIDEO CLEANUP AFTER POST DELETION
-- =====================================================

CREATE FUNCTION public.community_videos_on_post_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    IF NEW.post_type <> 'video'
       OR OLD.deleted_at IS NOT NULL
       OR NEW.deleted_at IS NULL
    THEN
        RETURN NEW;
    END IF;

    UPDATE public.community_post_videos
    SET status = 'deleted',
        deleted_at = clock_timestamp(),
        updated_at = clock_timestamp()
    WHERE post_id = NEW.id
      AND status <> 'deleted'
    RETURNING * INTO v_video;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF v_video.provider_asset_id IS NOT NULL THEN
        INSERT INTO public.community_video_cleanup_queue (
            provider,
            resource_type,
            resource_id
        )
        VALUES (
            v_video.provider,
            'asset',
            v_video.provider_asset_id
        )
        ON CONFLICT (
            provider,
            resource_type,
            resource_id
        ) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_video_post_deleted
AFTER UPDATE OF deleted_at
ON public.community_posts
FOR EACH ROW
WHEN (
    OLD.deleted_at IS NULL
    AND NEW.deleted_at IS NOT NULL
)
EXECUTE FUNCTION public.community_videos_on_post_deleted();


-- =====================================================
-- VIDEO FEED AND EDITING PERMISSIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.community_videos_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT
    ),
    public.community_videos_update(
        BIGINT, BIGINT, TEXT, TEXT
    ),
    public.community_videos_on_post_deleted()
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_list(
        BIGINT, INTEGER, TIMESTAMPTZ, BIGINT, BIGINT
    ),
    public.community_videos_update(
        BIGINT, BIGINT, TEXT, TEXT
    )
TO tulinkup_backend;


-- =====================================================
-- WEBHOOK EVENT DEDUPLICATION
-- =====================================================

CREATE FUNCTION public.community_videos_register_event(
    p_event_id TEXT,
    p_event_type TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_event_id IS NULL
       OR char_length(p_event_id) NOT BETWEEN 1 AND 255
       OR p_event_type IS NULL
       OR char_length(p_event_type) NOT BETWEEN 1 AND 255
    THEN
        RAISE EXCEPTION 'Invalid webhook event'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.community_video_webhook_events (
        provider,
        event_id,
        event_type
    )
    VALUES ('mux', p_event_id, p_event_type)
    ON CONFLICT (provider, event_id) DO NOTHING;

    RETURN FOUND;
END;
$$;


CREATE FUNCTION public.community_videos_complete_event(
    p_event_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE public.community_video_webhook_events
    SET processed_at = clock_timestamp()
    WHERE provider = 'mux'
      AND event_id = p_event_id
      AND processed_at IS NULL;

    RETURN FOUND;
END;
$$;


-- =====================================================
-- FAILED VIDEO MANAGEMENT
-- =====================================================

CREATE FUNCTION public.community_videos_mark_failed(
    p_video_id UUID,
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
    IF p_failure_code IS NULL
       OR p_failure_code !~ '^[a-z0-9_]{1,100}$'
    THEN
        RAISE EXCEPTION 'Invalid failure code'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.community_post_videos
    SET status = 'failed',
        failure_code = p_failure_code,
        updated_at = clock_timestamp()
    WHERE id = p_video_id
      AND status IN (
          'reserved',
          'uploading',
          'processing'
      )
    RETURNING * INTO v_video;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF v_video.provider_upload_id IS NOT NULL THEN
        INSERT INTO public.community_video_cleanup_queue (
            provider, resource_type, resource_id
        )
        VALUES (
            'mux', 'upload', v_video.provider_upload_id
        )
        ON CONFLICT (
            provider, resource_type, resource_id
        ) DO NOTHING;
    END IF;

    IF v_video.provider_asset_id IS NOT NULL THEN
        INSERT INTO public.community_video_cleanup_queue (
            provider, resource_type, resource_id
        )
        VALUES (
            'mux', 'asset', v_video.provider_asset_id
        )
        ON CONFLICT (
            provider, resource_type, resource_id
        ) DO NOTHING;
    END IF;

    RETURN TRUE;
END;
$$;


-- =====================================================
-- EXPIRED VIDEO RESERVATIONS
-- =====================================================

CREATE FUNCTION public.community_videos_expire_pending(
    p_limit INTEGER DEFAULT 100
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video RECORD;
    v_count INTEGER := 0;
BEGIN
    IF p_limit IS NULL
       OR p_limit NOT BETWEEN 1 AND 500
    THEN
        RAISE EXCEPTION 'Invalid cleanup batch size'
            USING ERRCODE = '22023';
    END IF;

    FOR v_video IN
        SELECT id
        FROM public.community_post_videos
        WHERE (
            status IN ('reserved', 'uploading')
            AND expires_at <= clock_timestamp()
        )
        OR (
            status = 'processing'
            AND updated_at <=
                clock_timestamp() - INTERVAL '24 hours'
        )
        OR (
            status = 'ready'
            AND post_id IS NULL
            AND ready_at <=
                clock_timestamp() - INTERVAL '24 hours'
        )
        ORDER BY created_at
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE public.community_post_videos
        SET status = 'expired',
            failure_code = 'upload_expired',
            updated_at = clock_timestamp()
        WHERE id = v_video.id;

        INSERT INTO public.community_video_cleanup_queue (
            provider, resource_type, resource_id
        )
        SELECT provider, 'upload', provider_upload_id
        FROM public.community_post_videos
        WHERE id = v_video.id
          AND provider_upload_id IS NOT NULL
        ON CONFLICT (
            provider, resource_type, resource_id
        ) DO NOTHING;

        INSERT INTO public.community_video_cleanup_queue (
            provider, resource_type, resource_id
        )
        SELECT provider, 'asset', provider_asset_id
        FROM public.community_post_videos
        WHERE id = v_video.id
          AND provider_asset_id IS NOT NULL
        ON CONFLICT (
            provider, resource_type, resource_id
        ) DO NOTHING;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;


-- =====================================================
-- CLEANUP JOB CLAIMING AND RETRY MANAGEMENT
-- =====================================================

ALTER TABLE public.community_video_cleanup_queue
    ADD COLUMN claim_token UUID;


CREATE FUNCTION public.community_videos_claim_cleanup(
    p_limit INTEGER DEFAULT 20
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
       OR p_limit NOT BETWEEN 1 AND 100
    THEN
        RAISE EXCEPTION 'Invalid cleanup batch size'
            USING ERRCODE = '22023';
    END IF;

    WITH pending AS (
        SELECT id
        FROM public.community_video_cleanup_queue
        WHERE completed_at IS NULL
          AND next_attempt_at <= clock_timestamp()
        ORDER BY next_attempt_at, id
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED
    ),
    claimed AS (
        UPDATE public.community_video_cleanup_queue q
        SET attempts = q.attempts + 1,
            claim_token = gen_random_uuid(),
            next_attempt_at =
                clock_timestamp() + INTERVAL '5 minutes'
        FROM pending
        WHERE q.id = pending.id
        RETURNING q.*
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'jobId', id::TEXT,
                'claimToken', claim_token::TEXT,
                'provider', provider,
                'resourceType', resource_type,
                'resourceId', resource_id,
                'attempts', attempts
            )
        ),
        '[]'::JSONB
    )
    INTO v_result
    FROM claimed;

    RETURN v_result;
END;
$$;


CREATE FUNCTION public.community_videos_finish_cleanup(
    p_job_id UUID,
    p_claim_token UUID,
    p_success BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_success IS NULL
       OR p_claim_token IS NULL
    THEN
        RAISE EXCEPTION 'Invalid cleanup result'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.community_video_cleanup_queue
    SET completed_at = CASE
            WHEN p_success THEN clock_timestamp()
            ELSE NULL
        END,
        claim_token = NULL,
        next_attempt_at = CASE
            WHEN p_success THEN clock_timestamp()
            ELSE clock_timestamp() +
                make_interval(
                    mins => LEAST(
                        1440,
                        5 * LEAST(attempts, 288)
                    )
                )
        END
    WHERE id = p_job_id
      AND claim_token = p_claim_token
      AND completed_at IS NULL;

    RETURN FOUND;
END;
$$;


-- =====================================================
-- RESTRICT CLEANUP AND WEBHOOK OPERATIONS
-- =====================================================

REVOKE ALL ON FUNCTION
    public.community_videos_register_event(TEXT, TEXT),
    public.community_videos_complete_event(TEXT),
    public.community_videos_mark_failed(UUID, TEXT),
    public.community_videos_expire_pending(INTEGER),
    public.community_videos_claim_cleanup(INTEGER),
    public.community_videos_finish_cleanup(
        UUID, UUID, BOOLEAN
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_register_event(TEXT, TEXT),
    public.community_videos_complete_event(TEXT),
    public.community_videos_mark_failed(UUID, TEXT),
    public.community_videos_expire_pending(INTEGER),
    public.community_videos_claim_cleanup(INTEGER),
    public.community_videos_finish_cleanup(
        UUID, UUID, BOOLEAN
    )
TO tulinkup_backend;


-- VIDEO LIFECYCLE HARDENING

CREATE OR REPLACE FUNCTION public.community_posts_list_v2(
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
          AND p.post_type IN (
              'text', 'question', 'resource'
          )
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


-- =====================================================
-- LATE PROVIDER ASSET RECONCILIATION
-- =====================================================

CREATE OR REPLACE FUNCTION public.community_videos_mark_processing(
    p_upload_id TEXT,
    p_asset_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    IF p_upload_id IS NULL
       OR p_upload_id !~ '^[A-Za-z0-9_-]{1,255}$'
       OR p_asset_id IS NULL
       OR p_asset_id !~ '^[A-Za-z0-9_-]{1,255}$'
    THEN
        RAISE EXCEPTION 'Invalid provider identifiers'
            USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_video
    FROM public.community_post_videos
    WHERE provider_upload_id = p_upload_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF v_video.provider_asset_id IS NOT NULL
       AND v_video.provider_asset_id <> p_asset_id
    THEN
        RAISE EXCEPTION 'Provider asset mismatch'
            USING ERRCODE = '22023';
    END IF;

    IF v_video.status IN (
        'failed', 'expired', 'deleted'
    ) THEN

        UPDATE public.community_post_videos
        SET provider_asset_id = p_asset_id,
            updated_at = clock_timestamp()
        WHERE id = v_video.id;

        INSERT INTO public.community_video_cleanup_queue (
            provider,
            resource_type,
            resource_id
        )
        VALUES ('mux', 'asset', p_asset_id)
        ON CONFLICT (
            provider, resource_type, resource_id
        ) DO NOTHING;

        RETURN TRUE;
    END IF;

    IF v_video.status = 'uploading' THEN

        UPDATE public.community_post_videos
        SET provider_asset_id = p_asset_id,
            status = 'processing',
            updated_at = clock_timestamp()
        WHERE id = v_video.id;

        RETURN TRUE;
    END IF;

    RETURN v_video.status IN (
        'processing', 'ready'
    )
    AND v_video.provider_asset_id = p_asset_id;
END;
$$;


-- =====================================================
-- OWNER-ONLY VIDEO STATUS
-- =====================================================

CREATE FUNCTION public.community_videos_get_status(
    p_actor_id BIGINT,
    p_video_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_video public.community_post_videos%ROWTYPE;
BEGIN
    PERFORM public.community_posts_check_rate(
        p_actor_id,
        'read'
    );

    SELECT *
    INTO v_video
    FROM public.community_post_videos
    WHERE id = p_video_id
      AND author_id = p_actor_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Video unavailable'
            USING ERRCODE = 'P0404';
    END IF;

    RETURN jsonb_build_object(
        'videoId', v_video.id::TEXT,
        'status', v_video.status,
        'postId', v_video.post_id::TEXT,
        'durationSeconds', v_video.duration_seconds,
        'width', v_video.width,
        'height', v_video.height,
        'failureCode', v_video.failure_code,
        'createdAt', v_video.created_at,
        'expiresAt', v_video.expires_at,
        'readyAt', v_video.ready_at
    );
END;
$$;


REVOKE ALL ON FUNCTION
    public.community_videos_get_status(BIGINT, UUID)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_videos_get_status(BIGINT, UUID)
TO tulinkup_backend;


-- =====================================================
-- ADDITIONAL CLEANUP INDEXES
-- =====================================================

CREATE INDEX community_post_videos_unpublished_idx
    ON public.community_post_videos (ready_at)
    WHERE status = 'ready'
      AND post_id IS NULL;

CREATE INDEX community_post_videos_processing_idx
    ON public.community_post_videos (updated_at)
    WHERE status = 'processing';

COMMIT;

BEGIN;

CREATE TABLE public.student_community_preferences (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,

    discoverable BOOLEAN NOT NULL DEFAULT FALSE,

    private_account BOOLEAN NOT NULL DEFAULT TRUE,

    share_affiliations BOOLEAN NOT NULL DEFAULT FALSE,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX student_community_discoverable_idx
    ON public.student_community_preferences(user_id)
    WHERE discoverable = TRUE;

CREATE TABLE public.student_follow_requests (
    follower_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    followed_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    status VARCHAR(20) NOT NULL DEFAULT 'pending',

    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    responded_at TIMESTAMPTZ,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (follower_id, followed_id),

    CONSTRAINT student_follow_no_self_follow
        CHECK (follower_id <> followed_id),

    CONSTRAINT student_follow_valid_status
        CHECK (
            status IN (
                'pending',
                'accepted',
                'declined',
                'cancelled',
                'unfollowed'
            )
        ),

    CONSTRAINT student_follow_valid_timestamps
        CHECK (
            updated_at >= requested_at
            AND (
                responded_at IS NULL
                OR (
                    responded_at >= requested_at
                    AND responded_at <= updated_at
                )
            )
        ),

    CONSTRAINT student_follow_response_required
        CHECK (
            (
                status IN ('pending', 'cancelled')
                AND responded_at IS NULL
            )
            OR
            (
                status IN (
                    'accepted',
                    'declined',
                    'unfollowed'
                )
                AND responded_at IS NOT NULL
            )
        )
);

CREATE INDEX student_follow_incoming_idx
    ON public.student_follow_requests(
        followed_id,
        status,
        requested_at DESC
    );

CREATE INDEX student_follow_outgoing_idx
    ON public.student_follow_requests(
        follower_id,
        status,
        requested_at DESC
    );

ALTER TABLE public.student_community_preferences
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.student_follow_requests
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.student_community_preferences,
    public.student_follow_requests
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

CREATE FUNCTION public.community_get_student_preferences(
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_preferences JSONB;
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

    SELECT jsonb_build_object(
        'discoverable', discoverable,
        'privateAccount', private_account,
        'shareAffiliations', share_affiliations
    )
    INTO v_preferences
    FROM public.student_community_preferences
    WHERE user_id = p_actor_id;

    RETURN COALESCE(
        v_preferences,
        jsonb_build_object(
            'discoverable', FALSE,
            'privateAccount', TRUE,
            'shareAffiliations', FALSE
        )
    );
END;
$$;

CREATE FUNCTION public.community_set_student_preferences(
    p_actor_id BIGINT,
    p_discoverable BOOLEAN,
    p_private_account BOOLEAN,
    p_share_affiliations BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_discoverable IS NULL
       OR p_private_account IS NULL
       OR p_share_affiliations IS NULL
    THEN
        RAISE EXCEPTION 'Invalid community preferences'
            USING ERRCODE = '22023';
    END IF;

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

    INSERT INTO public.student_community_preferences (
        user_id,
        discoverable,
        private_account,
        share_affiliations,
        updated_at
    )
    VALUES (
        p_actor_id,
        p_discoverable,
        p_private_account,
        p_share_affiliations,
        NOW()
    )
    ON CONFLICT (user_id)
    DO UPDATE SET
        discoverable = EXCLUDED.discoverable,
        private_account = EXCLUDED.private_account,
        share_affiliations = EXCLUDED.share_affiliations,
        updated_at = NOW();

    RETURN public.community_get_student_preferences(
        p_actor_id
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_get_student_preferences(BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_set_student_preferences(
        BIGINT, BOOLEAN, BOOLEAN, BOOLEAN
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_get_student_preferences(BIGINT)
TO tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_set_student_preferences(
        BIGINT, BOOLEAN, BOOLEAN, BOOLEAN
    )
TO tulinkup_backend;

COMMIT;

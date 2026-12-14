BEGIN;

ALTER TABLE public.student_follow_requests
ADD COLUMN end_reason VARCHAR(30);

ALTER TABLE public.student_follow_requests
ADD CONSTRAINT community_follow_end_reason_valid
CHECK (
    end_reason IS NULL
    OR (
        status = 'unfollowed'
        AND end_reason IN (
            'voluntary_unfollow',
            'removed_by_recipient',
            'blocked'
        )
    )
    OR (
        status = 'cancelled'
        AND end_reason = 'blocked'
    )
);

CREATE OR REPLACE FUNCTION public.community_follow_action(
    p_actor_id BIGINT,
    p_other_id BIGINT,
    p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_follower BIGINT;
    v_followed BIGINT;
    v_status TEXT;
    v_previous_update TIMESTAMPTZ;
    v_end_reason TEXT;
    v_now TIMESTAMPTZ;
    v_day DATE;
    v_count SMALLINT;
BEGIN
    IF p_actor_id IS NULL
       OR p_other_id IS NULL
       OR p_actor_id = p_other_id
       OR p_action IS NULL
       OR p_action NOT IN (
           'request',
           'cancel',
           'accept',
           'decline',
           'unfollow',
           'remove_follower'
       )
    THEN
        RAISE EXCEPTION 'Invalid follow action'
            USING ERRCODE = '22023';
    END IF;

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

    -- Serialize actions between the same two accounts.
    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'community-follow:' ||
            LEAST(p_actor_id, p_other_id)::text ||
            ':' ||
            GREATEST(p_actor_id, p_other_id)::text,
            0
        )
    );

    v_now := clock_timestamp();

    IF p_action IN ('request', 'accept') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.users
            WHERE id = p_other_id
              AND role = 'student'
              AND account_status = 'active'
              AND email_verified_at IS NOT NULL
        )
        OR EXISTS (
            SELECT 1
            FROM public.user_blocks b
            WHERE (
                b.blocker_id = p_actor_id
                AND b.blocked_id = p_other_id
            )
            OR (
                b.blocker_id = p_other_id
                AND b.blocked_id = p_actor_id
            )
        ) THEN
            RAISE EXCEPTION 'Follow action unavailable'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF p_action IN (
        'accept',
        'decline',
        'remove_follower'
    ) THEN
        v_follower := p_other_id;
        v_followed := p_actor_id;
    ELSE
        v_follower := p_actor_id;
        v_followed := p_other_id;
    END IF;

    SELECT status, updated_at, end_reason
    INTO v_status, v_previous_update, v_end_reason
    FROM public.student_follow_requests
    WHERE follower_id = v_follower
      AND followed_id = v_followed
    FOR UPDATE;

    IF p_action = 'request' THEN

        IF v_status NOT IN ('pending', 'accepted')
           OR v_status IS NULL
        THEN
            IF (
                SELECT count(*)
                FROM public.student_community_preferences
                WHERE user_id IN (p_actor_id, p_other_id)
                  AND discoverable = TRUE
            ) <> 2 THEN
                RAISE EXCEPTION 'Follow action unavailable'
                    USING ERRCODE = '42501';
            END IF;

            -- Prevent repeated unwanted requests.
            IF (
                   v_status = 'declined'
                   OR (
                       v_status = 'unfollowed'
                       AND v_end_reason IS DISTINCT FROM
                           'voluntary_unfollow'
                   )
                   OR (
                       v_status = 'cancelled'
                       AND v_end_reason = 'blocked'
                   )
               )
               AND v_previous_update >
                   v_now - interval '24 hours'
            THEN
                RAISE EXCEPTION 'Please try again later'
                    USING ERRCODE = 'P0429';
            END IF;

            IF v_status = 'cancelled'
               AND v_previous_update >
                   v_now - interval '1 minute'
            THEN
                RAISE EXCEPTION 'Please try again later'
                    USING ERRCODE = 'P0429';
            END IF;

            -- Limit new requests per student per UTC day.
            v_day := (v_now AT TIME ZONE 'UTC')::date;

            INSERT INTO public.student_community_follow_limits AS limits (
                user_id,
                window_day,
                request_count
            )
            VALUES (p_actor_id, v_day, 1)

            ON CONFLICT (user_id)
            DO UPDATE SET
                window_day = GREATEST(
                    limits.window_day,
                    EXCLUDED.window_day
                ),

                request_count = CASE
                    WHEN limits.window_day < EXCLUDED.window_day
                    THEN 1
                    ELSE limits.request_count + 1
                END

            WHERE
                limits.window_day < EXCLUDED.window_day
                OR limits.request_count < 30

            RETURNING request_count INTO v_count;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Follow request limit reached'
                    USING ERRCODE = 'P0429';
            END IF;

            INSERT INTO public.student_follow_requests (
                follower_id,
                followed_id,
                status,
                requested_at,
                responded_at,
                updated_at
            )
            VALUES (
                v_follower,
                v_followed,
                'pending',
                v_now,
                NULL,
                v_now
            )

            ON CONFLICT (follower_id, followed_id)
            DO UPDATE SET
                status = 'pending',
                requested_at = v_now,
                responded_at = NULL,
                end_reason = NULL,
                updated_at = v_now;

            v_status := 'pending';
        END IF;

    ELSIF p_action IN ('accept', 'decline') THEN

        IF (
            p_action = 'accept'
            AND v_status = 'accepted'
        ) OR (
            p_action = 'decline'
            AND v_status = 'declined'
        ) THEN
            NULL;

        ELSIF v_status IS DISTINCT FROM 'pending' THEN
            RAISE EXCEPTION 'Follow request is not pending'
                USING ERRCODE = 'P0409';

        ELSE
            IF p_action = 'accept'
               AND (
                   SELECT count(*)
                   FROM public.student_community_preferences
                   WHERE user_id IN (p_actor_id, p_other_id)
                     AND discoverable = TRUE
               ) <> 2
            THEN
                RAISE EXCEPTION 'Follow action unavailable'
                    USING ERRCODE = '42501';
            END IF;

            v_status := CASE
                WHEN p_action = 'accept' THEN 'accepted'
                ELSE 'declined'
            END;

            UPDATE public.student_follow_requests
            SET
                status = v_status,
                responded_at = GREATEST(requested_at, v_now),
                updated_at = GREATEST(updated_at, v_now)
            WHERE follower_id = v_follower
              AND followed_id = v_followed;
        END IF;

    ELSIF p_action = 'cancel' THEN

        IF v_status = 'cancelled' THEN
            NULL;

        ELSIF v_status IS DISTINCT FROM 'pending' THEN
            RAISE EXCEPTION 'Follow request is not pending'
                USING ERRCODE = 'P0409';

        ELSE
            UPDATE public.student_follow_requests
            SET
                status = 'cancelled',
                updated_at = GREATEST(updated_at, v_now)
            WHERE follower_id = v_follower
              AND followed_id = v_followed;

            v_status := 'cancelled';
        END IF;

    ELSIF p_action IN ('unfollow', 'remove_follower') THEN

        IF v_status = 'unfollowed' THEN
            NULL;

        ELSIF v_status IS DISTINCT FROM 'accepted' THEN
            RAISE EXCEPTION 'No accepted follow relationship'
                USING ERRCODE = 'P0409';

        ELSE
            UPDATE public.student_follow_requests
            SET
                status = 'unfollowed',
                end_reason = CASE
                    WHEN p_action = 'unfollow'
                    THEN 'voluntary_unfollow'
                    ELSE 'removed_by_recipient'
                END,
                updated_at = GREATEST(updated_at, v_now)
            WHERE follower_id = v_follower
              AND followed_id = v_followed;

            v_status := 'unfollowed';
        END IF;

    END IF;

    RETURN jsonb_build_object(
        'followerId', v_follower::text,
        'followedId', v_followed::text,
        'status', v_status
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.community_revoke_follows_on_block()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(
        hashtextextended(
            'community-follow:' ||
            LEAST(NEW.blocker_id, NEW.blocked_id)::text ||
            ':' ||
            GREATEST(NEW.blocker_id, NEW.blocked_id)::text,
            0
        )
    );

    UPDATE public.student_follow_requests
    SET
        status = CASE
            WHEN status = 'pending' THEN 'cancelled'
            ELSE 'unfollowed'
        END,

        end_reason = 'blocked',

        updated_at = GREATEST(
            updated_at,
            clock_timestamp()
        )

    WHERE status IN ('pending', 'accepted')
      AND (
          (
              follower_id = NEW.blocker_id
              AND followed_id = NEW.blocked_id
          )
          OR (
              follower_id = NEW.blocked_id
              AND followed_id = NEW.blocker_id
          )
      );

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_follow_state(
    p_actor_id BIGINT,
    p_other_id BIGINT
)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'outgoingStatus',
        CASE
            WHEN outgoing.status IN ('pending', 'accepted')
            THEN outgoing.status
            ELSE 'none'
        END,

        'incomingStatus',
        CASE
            WHEN incoming.status IN ('pending', 'accepted')
            THEN incoming.status
            ELSE 'none'
        END,

        'canFollow',
        COALESCE(
            own_preferences.discoverable
            AND other_preferences.discoverable
            AND (
                outgoing.status IS NULL
                OR (
                    outgoing.status = 'unfollowed'
                    AND outgoing.end_reason = 'voluntary_unfollow'
                )
                OR (
                    (
                        outgoing.status = 'declined'
                        OR (
                            outgoing.status = 'unfollowed'
                            AND outgoing.end_reason IS DISTINCT FROM
                                'voluntary_unfollow'
                        )
                        OR (
                            outgoing.status = 'cancelled'
                            AND outgoing.end_reason = 'blocked'
                        )
                    )
                    AND outgoing.updated_at <=
                        NOW() - interval '24 hours'
                )
                OR (
                    outgoing.status = 'cancelled'
                    AND outgoing.end_reason IS DISTINCT FROM 'blocked'
                    AND outgoing.updated_at <=
                        NOW() - interval '1 minute'
                )
            ),
            FALSE
        ),

        'canAccept',
        COALESCE(
            own_preferences.discoverable
            AND other_preferences.discoverable
            AND incoming.status = 'pending',
            FALSE
        )
    )

    FROM (SELECT 1) seed

    LEFT JOIN public.student_community_preferences own_preferences
        ON own_preferences.user_id = p_actor_id

    LEFT JOIN public.student_community_preferences other_preferences
        ON other_preferences.user_id = p_other_id

    LEFT JOIN public.student_follow_requests outgoing
        ON outgoing.follower_id = p_actor_id
       AND outgoing.followed_id = p_other_id

    LEFT JOIN public.student_follow_requests incoming
        ON incoming.follower_id = p_other_id
       AND incoming.followed_id = p_actor_id;
$$;

REVOKE ALL ON FUNCTION
    public.community_follow_state(BIGINT, BIGINT),
    public.community_revoke_follows_on_block()
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_follow_action(BIGINT, BIGINT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_follow_action(BIGINT, BIGINT, TEXT)
TO tulinkup_backend;

COMMIT;

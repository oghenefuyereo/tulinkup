BEGIN;

CREATE FUNCTION public.community_get_student_profile(
    p_actor_id BIGINT,
    p_target_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_name TEXT;
    v_biography TEXT;
    v_interests TEXT;
    v_discoverable BOOLEAN;
    v_private BOOLEAN;
    v_share_affiliations BOOLEAN;
    v_state JSONB;
    v_can_view_details BOOLEAN;
    v_has_accepted_follow BOOLEAN;
    v_affiliations JSONB := '[]'::jsonb;
    v_details JSONB;
    v_counts JSONB;
    v_window TIMESTAMPTZ;
    v_count SMALLINT;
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

    IF p_target_id IS NULL
       OR p_target_id <= 0
       OR p_target_id = p_actor_id
    THEN
        RAISE EXCEPTION 'Invalid profile request'
            USING ERRCODE = '22023';
    END IF;

    -- Share the existing Community discovery read quota.
    v_window := date_trunc('minute', NOW());

    INSERT INTO public.student_community_discovery_limits AS limits (
        user_id,
        window_start,
        request_count
    )
    VALUES (p_actor_id, v_window, 1)

    ON CONFLICT (user_id)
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
        OR limits.request_count < 20

    RETURNING request_count INTO v_count;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community read limit exceeded'
            USING ERRCODE = 'P0429';
    END IF;

    SELECT
        COALESCE(
            NULLIF(btrim(sp.display_name), ''),
            u.full_name
        ),

        COALESCE(sp.biography, ''),
        COALESCE(sp.learning_interests, ''),
        COALESCE(cp.discoverable, FALSE),
        COALESCE(cp.private_account, TRUE),
        COALESCE(cp.share_affiliations, FALSE)

    INTO
        v_name,
        v_biography,
        v_interests,
        v_discoverable,
        v_private,
        v_share_affiliations

    FROM public.users u

    LEFT JOIN public.student_profiles sp
        ON sp.user_id = u.id

    LEFT JOIN public.student_community_preferences cp
        ON cp.user_id = u.id

    WHERE u.id = p_target_id
      AND u.role = 'student'
      AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('available', FALSE);
    END IF;

    -- Blocked users cannot view each other's profiles.
    IF EXISTS (
        SELECT 1
        FROM public.user_blocks b
        WHERE (
            b.blocker_id = p_actor_id
            AND b.blocked_id = p_target_id
        )
        OR (
            b.blocker_id = p_target_id
            AND b.blocked_id = p_actor_id
        )
    ) THEN
        RETURN jsonb_build_object('available', FALSE);
    END IF;

    v_state := public.community_follow_state(
        p_actor_id,
        p_target_id
    );

    v_has_accepted_follow :=
        v_state->>'incomingStatus' = 'accepted'
        OR v_state->>'outgoingStatus' = 'accepted';

    -- Hidden accounts remain accessible only through
    -- relevant existing relationships.
    IF NOT v_discoverable
       AND NOT v_has_accepted_follow
       AND v_state->>'incomingStatus' <> 'pending'
       AND v_state->>'outgoingStatus' <> 'pending'
    THEN
        RETURN jsonb_build_object('available', FALSE);
    END IF;

    -- Private profile details require approval in
    -- the viewer-to-profile-owner direction.
    v_can_view_details :=
        v_state->>'outgoingStatus' = 'accepted'
        OR (
            NOT v_private
            AND (
                v_discoverable
                OR v_has_accepted_follow
            )
        );

    IF v_share_affiliations THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'institutionId', i.id::text,
                    'institutionName', i.name,
                    'programName', p.name,
                    'affiliationType', m.affiliation_type
                )
                ORDER BY i.name, i.id
            ),
            '[]'::jsonb
        )
        INTO v_affiliations

        FROM public.campus_memberships m

        JOIN public.campus_institutions i
            ON i.id = m.institution_id
           AND i.enabled = TRUE

        LEFT JOIN public.campus_programs p
            ON p.id = m.program_id
           AND p.institution_id = m.institution_id
           AND p.enabled = TRUE

        WHERE m.user_id = p_target_id
          AND m.status = 'active';
    END IF;

    IF v_can_view_details THEN
        v_details := jsonb_build_object(
            'biography', v_biography,
            'learningInterests', v_interests
        );

        SELECT jsonb_build_object(
            'followers',
            count(*) FILTER (
                WHERE f.followed_id = p_target_id
            ),

            'following',
            count(*) FILTER (
                WHERE f.follower_id = p_target_id
            )
        )
        INTO v_counts

        FROM public.student_follow_requests f

        JOIN public.users other_user
          ON other_user.id = CASE
              WHEN f.follower_id = p_target_id
              THEN f.followed_id
              ELSE f.follower_id
          END

        WHERE f.status = 'accepted'
          AND (
              f.follower_id = p_target_id
              OR f.followed_id = p_target_id
          )
          AND other_user.role = 'student'
          AND other_user.account_status = 'active'
          AND other_user.email_verified_at IS NOT NULL

          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks b
              WHERE (
                  b.blocker_id = p_target_id
                  AND b.blocked_id = other_user.id
              )
              OR (
                  b.blocker_id = other_user.id
                  AND b.blocked_id = p_target_id
              )
          );
    END IF;

    RETURN jsonb_build_object(
        'available', TRUE,

        'profile',
        jsonb_build_object(
            'userId', p_target_id::text,
            'displayName', v_name,
            'privateAccount', v_private,
            'canViewDetails', v_can_view_details,
            'affiliations', v_affiliations,
            'details', v_details,
            'counts', v_counts,
            'hasAcceptedRelationship',
                v_has_accepted_follow
        ) || v_state
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_get_student_profile(BIGINT, BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_get_student_profile(BIGINT, BIGINT)
TO tulinkup_backend;

COMMIT;

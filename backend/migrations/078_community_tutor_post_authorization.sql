BEGIN;

-- Allow eligible students and approved tutors
-- to participate in the shared Learning Feed.

CREATE OR REPLACE FUNCTION public.community_posts_require_actor(
    p_actor_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    PERFORM 1
    FROM public.users u
    WHERE u.id = p_actor_id
      AND public.community_is_eligible_member(u.id)
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Community access denied'
            USING ERRCODE = '42501';
    END IF;

    -- Protect tutor approval during the transaction.
    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = p_actor_id
          AND u.role = 'tutor'
    ) THEN
        PERFORM 1
        FROM public.tutor_profiles tp
        WHERE tp.user_id = p_actor_id
          AND tp.approval_status = 'approved'
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Community access denied'
                USING ERRCODE = '42501';
        END IF;
    END IF;
END;
$function$;


CREATE OR REPLACE FUNCTION public.community_posts_can_view(
    p_actor_id BIGINT,
    p_author_id BIGINT,
    p_visibility TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
    v_private BOOLEAN;
    v_discoverable BOOLEAN;
    v_following BOOLEAN;
BEGIN
    IF p_actor_id IS NULL
       OR p_author_id IS NULL
       OR p_visibility IS NULL
       OR p_visibility NOT IN (
           'community', 'followers', 'only_me'
       )
    THEN
        RETURN FALSE;
    END IF;

    IF NOT public.community_is_eligible_member(
        p_actor_id
    ) THEN
        RETURN FALSE;
    END IF;

    SELECT
        COALESCE(cp.private_account, u.role <> 'tutor'),
        COALESCE(cp.discoverable, u.role = 'tutor')
    INTO
        v_private,
        v_discoverable
    FROM public.users u
    LEFT JOIN public.student_community_preferences cp
        ON cp.user_id = u.id
    WHERE u.id = p_author_id
      AND public.community_is_eligible_member(u.id);

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    IF p_actor_id = p_author_id THEN
        RETURN TRUE;
    END IF;

    IF p_visibility = 'only_me' THEN
        RETURN FALSE;
    END IF;

    IF EXISTS (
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
    ) THEN
        RETURN FALSE;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.student_follow_requests f
        WHERE f.follower_id = p_actor_id
          AND f.followed_id = p_author_id
          AND f.status = 'accepted'
    )
    INTO v_following;

    IF p_visibility = 'followers'
       OR v_private
       OR NOT v_discoverable
    THEN
        RETURN v_following;
    END IF;

    RETURN p_visibility = 'community';
END;
$function$;


CREATE OR REPLACE FUNCTION
public.community_interactions_can_view_author(
    p_actor_id BIGINT,
    p_author_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
    SELECT
        public.community_is_eligible_member(p_actor_id)
        AND public.community_is_eligible_member(p_author_id)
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
$function$;


-- Keep internal authorization functions inaccessible
-- to application clients and direct backend calls.

REVOKE ALL ON FUNCTION
    public.community_posts_require_actor(BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_posts_can_view(BIGINT, BIGINT, TEXT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

REVOKE ALL ON FUNCTION
    public.community_interactions_can_view_author(
        BIGINT, BIGINT
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;


-- Role-aware community author display names.
-- Preserve existing function signatures and permissions.

DO $migration$
DECLARE
    v_signature TEXT;
    v_definition TEXT;
    v_original TEXT;
    v_old_name TEXT;
    v_new_name TEXT;
    v_old_join TEXT;
    v_new_join TEXT;
BEGIN
    v_old_name :=
        'NULLIF(btrim(sp.display_name), '''')';

    v_new_name := $replacement$
        CASE
            WHEN u.role = 'tutor'
            THEN NULLIF(btrim(tp.display_name), '')
            ELSE NULLIF(btrim(sp.display_name), '')
        END
$replacement$;

    FOREACH v_signature IN ARRAY ARRAY[
        'public.community_posts_list(bigint,integer,timestamptz,bigint,bigint)',
        'public.community_posts_list_v2(bigint,integer,timestamptz,bigint,bigint,text)',
        'public.community_videos_list(bigint,integer,timestamptz,bigint,bigint)',
        'public.community_interactions_list_comments(bigint,bigint,bigint,integer,timestamptz,bigint)'
    ]
    LOOP
        v_definition := pg_get_functiondef(
            v_signature::regprocedure
        );

        v_original := v_definition;

        IF (
            length(v_definition) -
            length(replace(v_definition, v_old_name, ''))
        ) / length(v_old_name) <> 1 THEN
            RAISE EXCEPTION
                'Unexpected display name expression: %',
                v_signature;
        END IF;

        IF v_signature LIKE
            'public.community_interactions_list_comments(%'
        THEN
            v_old_join := $join$
LEFT JOIN public.student_profiles sp
            ON sp.user_id = c.author_id
$join$;

            v_new_join := $join$
LEFT JOIN public.student_profiles sp
            ON sp.user_id = c.author_id
           AND u.role = 'student'
        LEFT JOIN public.tutor_profiles tp
            ON tp.user_id = c.author_id
           AND u.role = 'tutor'
$join$;
        ELSE
            v_old_join := $join$
LEFT JOIN public.student_profiles sp
          ON sp.user_id = p.author_id
$join$;

            v_new_join := $join$
LEFT JOIN public.student_profiles sp
          ON sp.user_id = p.author_id
         AND u.role = 'student'
        LEFT JOIN public.tutor_profiles tp
          ON tp.user_id = p.author_id
         AND u.role = 'tutor'
$join$;
        END IF;

        v_old_join := btrim(v_old_join, E'\n');
        v_new_join := btrim(v_new_join, E'\n');

        IF (
            length(v_definition) -
            length(replace(v_definition, v_old_join, ''))
        ) / length(v_old_join) <> 1 THEN
            RAISE EXCEPTION
                'Unexpected profile join: %',
                v_signature;
        END IF;

        v_definition := replace(
            v_definition,
            v_old_name,
            v_new_name
        );

        v_definition := replace(
            v_definition,
            v_old_join,
            v_new_join
        );

        IF v_definition = v_original
           OR position(
               'LEFT JOIN public.tutor_profiles tp'
               IN v_definition
           ) = 0
        THEN
            RAISE EXCEPTION
                'Role-aware update failed: %',
                v_signature;
        END IF;

        EXECUTE v_definition;

        RAISE NOTICE
            'Role-aware author names enabled: %',
            v_signature;
    END LOOP;
END;
$migration$;


COMMIT;

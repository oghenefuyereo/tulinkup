BEGIN;

CREATE OR REPLACE FUNCTION public.community_discover_students(
    p_actor_id BIGINT,
    p_filter TEXT DEFAULT 'all',
    p_search TEXT DEFAULT '',
    p_page INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_search TEXT;
    v_result JSONB;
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

    IF p_filter IS NULL
       OR p_filter NOT IN (
           'all',
           'campus',
           'program',
           'alumni',
           'learners'
       )
       OR p_search IS NULL
       OR char_length(p_search) > 100
       OR p_page IS NULL
       OR p_page < 1
       OR p_page > 1000
    THEN
        RAISE EXCEPTION 'Invalid discovery filters'
            USING ERRCODE = '22023';
    END IF;

    v_search := lower(btrim(p_search));

    WITH actor_memberships AS (
        SELECT
            m.institution_id,
            p.id AS program_id
        FROM public.campus_memberships m

        JOIN public.campus_institutions i
          ON i.id = m.institution_id
         AND i.enabled = TRUE

        LEFT JOIN public.campus_programs p
          ON p.id = m.program_id
         AND p.institution_id = m.institution_id
         AND p.enabled = TRUE

        WHERE m.user_id = p_actor_id
          AND m.status = 'active'
    ),

    eligible AS (
        SELECT
            u.id AS user_id,

            COALESCE(
                NULLIF(btrim(sp.display_name), ''),
                u.full_name
            ) AS display_name,

            cp.private_account,
            cp.share_affiliations

        FROM public.users u

        JOIN public.student_community_preferences cp
          ON cp.user_id = u.id
         AND cp.discoverable = TRUE

        LEFT JOIN public.student_profiles sp
          ON sp.user_id = u.id

        WHERE u.id <> p_actor_id
          AND u.role = 'student'
          AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL

          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks b
              WHERE (
                  b.blocker_id = p_actor_id
                  AND b.blocked_id = u.id
              )
              OR (
                  b.blocker_id = u.id
                  AND b.blocked_id = p_actor_id
              )
          )
    ),

    cards AS (
        SELECT
            e.user_id,
            e.display_name,
            e.private_account,
            a.affiliations,
            a.same_campus,
            a.same_program,
            a.has_alumni,
            a.matches_search

        FROM eligible e

        CROSS JOIN LATERAL (
            SELECT
                COALESCE(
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
                ) AS affiliations,

                COALESCE(
                    bool_or(
                        am.institution_id IS NOT NULL
                    ),
                    FALSE
                ) AS same_campus,

                COALESCE(
                    bool_or(
                        p.id IS NOT NULL
                        AND am.program_id = p.id
                    ),
                    FALSE
                ) AS same_program,

                COALESCE(
                    bool_or(
                        m.affiliation_type = 'alumni'
                    ),
                    FALSE
                ) AS has_alumni,

                COALESCE(
                    bool_or(
                        strpos(
                            lower(i.name),
                            v_search
                        ) > 0
                        OR strpos(
                            lower(COALESCE(p.name, '')),
                            v_search
                        ) > 0
                    ),
                    FALSE
                ) AS matches_search

            FROM public.campus_memberships m

            JOIN public.campus_institutions i
              ON i.id = m.institution_id
             AND i.enabled = TRUE

            LEFT JOIN public.campus_programs p
              ON p.id = m.program_id
             AND p.institution_id = m.institution_id
             AND p.enabled = TRUE

            LEFT JOIN actor_memberships am
              ON am.institution_id = m.institution_id

            WHERE m.user_id = e.user_id
              AND m.status = 'active'
              AND e.share_affiliations = TRUE

        ) a
    ),

    page_rows AS (
        SELECT *
        FROM cards
        WHERE (
            v_search = ''
            OR strpos(
                lower(display_name),
                v_search
            ) > 0
            OR matches_search
        )
        AND (
            p_filter = 'all'
            OR (
                p_filter = 'campus'
                AND same_campus
            )
            OR (
                p_filter = 'program'
                AND same_program
            )
            OR (
                p_filter = 'alumni'
                AND has_alumni
            )
            OR (
                p_filter = 'learners'
                AND jsonb_array_length(affiliations) = 0
            )
        )
        ORDER BY
            same_program DESC,
            same_campus DESC,
            lower(display_name),
            user_id
        LIMIT 21
        OFFSET ((p_page - 1) * 20)
    ),

    visible_rows AS (
        SELECT *
        FROM page_rows
        ORDER BY
            same_program DESC,
            same_campus DESC,
            lower(display_name),
            user_id
        LIMIT 20
    )

    SELECT jsonb_build_object(
        'students',
        COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'userId', user_id::text,
                    'displayName', display_name,
                    'privateAccount', private_account,
                    'affiliations', affiliations,
                    'sameCampus', same_campus,
                    'sameProgram', same_program,
                    'hasAlumniAffiliation', has_alumni
                )
                || public.community_follow_state(
                    p_actor_id,
                    user_id
                )
                ORDER BY
                    same_program DESC,
                    same_campus DESC,
                    lower(display_name),
                    user_id
            )
            FROM visible_rows
        ), '[]'::jsonb),

        'page', p_page,

        'hasMore', (
            SELECT count(*) > 20
            FROM page_rows
        )
    )
    INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_discover_students(
        BIGINT, TEXT, TEXT, INTEGER
    )
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

COMMIT;

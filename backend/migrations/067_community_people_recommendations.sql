BEGIN;

CREATE FUNCTION public.community_recommend_students(
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_result JSONB;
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

    -- Share the existing Community read quota.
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

    -- Recommendations require Community discoverability.
    IF NOT EXISTS (
        SELECT 1
        FROM public.student_community_preferences
        WHERE user_id = p_actor_id
          AND discoverable = TRUE
    ) THEN
        RETURN jsonb_build_object(
            'students', '[]'::jsonb
        );
    END IF;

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
            cp.share_affiliations,
            state.follow_state

        FROM public.users u

        JOIN public.student_community_preferences cp
          ON cp.user_id = u.id
         AND cp.discoverable = TRUE

        LEFT JOIN public.student_profiles sp
          ON sp.user_id = u.id

        CROSS JOIN LATERAL (
            SELECT public.community_follow_state(
                p_actor_id,
                u.id
            ) AS follow_state
        ) state

        WHERE u.id <> p_actor_id
          AND u.role = 'student'
          AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL

          AND state.follow_state->>'outgoingStatus' = 'none'
          AND state.follow_state->>'canFollow' = 'true'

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
            e.*,
            a.affiliations,
            a.same_campus,
            a.same_program,
            a.same_campus_alumni,
            a.same_campus_student,
            a.has_alumni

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
                    bool_or(matches.same_campus),
                    FALSE
                ) AS same_campus,

                COALESCE(
                    bool_or(matches.same_program),
                    FALSE
                ) AS same_program,

                COALESCE(
                    bool_or(
                        matches.same_campus
                        AND m.affiliation_type = 'alumni'
                    ),
                    FALSE
                ) AS same_campus_alumni,

                COALESCE(
                    bool_or(
                        matches.same_campus
                        AND m.affiliation_type = 'student'
                    ),
                    FALSE
                ) AS same_campus_student,

                COALESCE(
                    bool_or(m.affiliation_type = 'alumni'),
                    FALSE
                ) AS has_alumni

            FROM public.campus_memberships m

            JOIN public.campus_institutions i
              ON i.id = m.institution_id
             AND i.enabled = TRUE

            LEFT JOIN public.campus_programs p
              ON p.id = m.program_id
             AND p.institution_id = m.institution_id
             AND p.enabled = TRUE

            CROSS JOIN LATERAL (
                SELECT
                    EXISTS (
                        SELECT 1
                        FROM actor_memberships am
                        WHERE am.institution_id = m.institution_id
                    ) AS same_campus,

                    EXISTS (
                        SELECT 1
                        FROM actor_memberships am
                        WHERE am.institution_id = m.institution_id
                          AND am.program_id = p.id
                          AND m.affiliation_type = 'student'
                    ) AS same_program
            ) matches

            WHERE m.user_id = e.user_id
              AND m.status = 'active'
              AND e.share_affiliations = TRUE
        ) a
    ),

    ranked AS (
        SELECT
            cards.*,

            CASE
                WHEN same_program THEN 100
                WHEN same_campus_student THEN 80
                WHEN same_campus_alumni THEN 60
                ELSE 20
            END AS ranking,

            CASE
                WHEN same_program THEN 'program_mate'
                WHEN same_campus_student THEN 'schoolmate'
                WHEN same_campus_alumni THEN 'alumni'
                ELSE 'other_learner'
            END AS recommendation_reason

        FROM cards
    ),

    selected AS (
        SELECT *
        FROM ranked
        ORDER BY
            ranking DESC,
            lower(display_name),
            user_id
        LIMIT 3
    )

    SELECT jsonb_build_object(
        'students',
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'userId', user_id::text,
                    'displayName', display_name,
                    'privateAccount', private_account,
                    'affiliations', affiliations,
                    'sameCampus', same_campus,
                    'sameProgram', same_program,
                    'hasAlumniAffiliation', has_alumni,
                    'recommendationReason', recommendation_reason
                ) || follow_state

                ORDER BY
                    ranking DESC,
                    lower(display_name),
                    user_id
            ),
            '[]'::jsonb
        )
    )
    INTO v_result
    FROM selected;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_recommend_students(BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_recommend_students(BIGINT)
TO tulinkup_backend;

COMMIT;

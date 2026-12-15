BEGIN;

CREATE OR REPLACE FUNCTION public.community_is_eligible_member(
    p_user_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = p_user_id
          AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL
          AND (
              u.role = 'student'
              OR (
                  u.role = 'tutor'
                  AND EXISTS (
                      SELECT 1
                      FROM public.tutor_profiles tp
                      WHERE tp.user_id = u.id
                        AND tp.approval_status = 'approved'
                  )
              )
          )
    );
$function$;

REVOKE ALL ON FUNCTION
    public.community_is_eligible_member(BIGINT)
FROM PUBLIC, anon, authenticated, tulinkup_backend;

-- Extend existing authorization without changing function
-- signatures, ownership, grants or relationship data.

DO $migration$
DECLARE
    v_signature TEXT;
    v_definition TEXT;
    v_updated TEXT;
    v_expected INTEGER;
    v_actual INTEGER;
BEGIN
    FOR v_signature, v_expected IN
        SELECT *
        FROM (
            VALUES
                (
                    'public.community_follow_action(bigint,bigint,text)',
                    2
                ),
                (
                    'public.community_get_student_preferences(bigint)',
                    1
                ),
                (
                    'public.community_set_student_preferences(bigint,boolean,boolean,boolean)',
                    1
                ),
                (
                    'public.community_get_student_profile(bigint,bigint)',
                    3
                ),
                (
                    'public.community_list_follows(bigint,text,integer)',
                    2
                )
        ) AS functions(signature, expected)
    LOOP
        v_definition := pg_get_functiondef(
            v_signature::regprocedure
        );

        -- Verify the expected number of student-only
        -- authorization predicates before changing anything.
        SELECT count(*)::integer
        INTO v_actual
        FROM regexp_matches(
            v_definition,
            'role = ''student''',
            'g'
        );

        IF v_actual <> v_expected THEN
            RAISE EXCEPTION
                'Unexpected authorization structure in %: expected %, found %',
                v_signature,
                v_expected,
                v_actual;
        END IF;

        v_updated := v_definition;

        -- Profile relationship counts.
        v_updated := replace(
            v_updated,
            'other_user.role = ''student''',
            'public.community_is_eligible_member(other_user.id)'
        );

        -- Profile targets and follow-list participants.
        v_updated := replace(
            v_updated,
            'u.role = ''student''',
            'public.community_is_eligible_member(u.id)'
        );

        -- Unaliased actor and target checks.
        v_updated := replace(
            v_updated,
            'role = ''student''',
            'public.community_is_eligible_member(id)'
        );

        IF v_updated = v_definition THEN
            RAISE EXCEPTION
                'No authorization changes made to %',
                v_signature;
        END IF;

        IF position(
            'role = ''student''' IN v_updated
        ) > 0 THEN
            RAISE EXCEPTION
                'Student-only restriction remains in %',
                v_signature;
        END IF;

        EXECUTE v_updated;

        RAISE NOTICE 'Updated %', v_signature;
    END LOOP;
END;
$migration$;

-- Verify that internal helpers remain restricted.

DO $verification$
BEGIN
    IF has_function_privilege(
        'tulinkup_backend',
        'public.community_is_eligible_member(bigint)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Eligibility helper must remain restricted';
    END IF;

    IF has_function_privilege(
        'tulinkup_backend',
        'public.community_follow_state(bigint,bigint)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Follow-state helper must remain restricted';
    END IF;
END;
$verification$;

COMMIT;

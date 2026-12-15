BEGIN;

DO $migration$
DECLARE
    v_signature TEXT;
    v_definition TEXT;
    v_updated TEXT;
    v_old TEXT;
    v_new TEXT;
BEGIN
    FOR v_signature IN
        SELECT unnest(ARRAY[
            'public.community_get_student_profile(bigint,bigint)',
            'public.community_list_follows(bigint,text,integer)'
        ])
    LOOP
        v_definition := pg_get_functiondef(
            v_signature::regprocedure
        );

        v_updated := v_definition;

        -- Ensure migration 076 is already applied.
        IF position(
            'public.community_is_eligible_member'
            IN v_definition
        ) = 0 THEN
            RAISE EXCEPTION
                'Migration 076 required before updating %',
                v_signature;
        END IF;

        -- Add the tutor profile source.
        v_old := 'ON sp.user_id = u.id';

        v_new := 'ON sp.user_id = u.id
            AND u.role = ''student''

        LEFT JOIN public.tutor_profiles tp
            ON tp.user_id = u.id
           AND u.role = ''tutor''
           AND tp.approval_status = ''approved''';

        IF position(v_old IN v_updated) = 0 THEN
            RAISE EXCEPTION
                'Expected profile join missing in %',
                v_signature;
        END IF;

        v_updated := replace(
            v_updated, v_old, v_new
        );

        -- Resolve the correct display name by role.
        v_old := 'NULLIF(btrim(sp.display_name), '''')';

        v_new := 'CASE
                WHEN u.role = ''tutor''
                THEN NULLIF(btrim(tp.display_name), '''')
                ELSE NULLIF(btrim(sp.display_name), '''')
            END';

        IF position(v_old IN v_updated) = 0 THEN
            RAISE EXCEPTION
                'Expected display name missing in %',
                v_signature;
        END IF;

        v_updated := replace(
            v_updated, v_old, v_new
        );

        IF v_signature =
            'public.community_get_student_profile(bigint,bigint)'
        THEN

            -- Resolve biography using the correct profile.
            v_old := 'COALESCE(sp.biography, '''')';

            v_new := 'CASE
                WHEN u.role = ''tutor''
                THEN COALESCE(
                    NULLIF(btrim(tp.biography), ''''),
                    tp.bio,
                    ''''
                )
                ELSE COALESCE(sp.biography, '''')
            END';

            IF position(v_old IN v_updated) = 0 THEN
                RAISE EXCEPTION
                    'Expected biography expression missing';
            END IF;

            v_updated := replace(
                v_updated, v_old, v_new
            );

            -- Add account role to the profile response.
            v_old := '''userId'', p_target_id::text,';

            v_new := '''userId'', p_target_id::text,
                ''role'', (
                    SELECT profile_user.role
                    FROM public.users profile_user
                    WHERE profile_user.id = p_target_id
                ),';

            IF position(v_old IN v_updated) = 0 THEN
                RAISE EXCEPTION
                    'Expected profile response missing';
            END IF;

            v_updated := replace(
                v_updated, v_old, v_new
            );

        ELSE

            -- Include account role in follower list rows.
            v_old := 'r.ordered_at,';

            v_new := 'r.ordered_at,
                u.role AS member_role,';

            IF position(v_old IN v_updated) = 0 THEN
                RAISE EXCEPTION
                    'Expected follower row structure missing';
            END IF;

            v_updated := replace(
                v_updated, v_old, v_new
            );

            v_old := '''userId'', other_id::text,';

            v_new := '''userId'', other_id::text,
                ''role'', member_role,';

            IF position(v_old IN v_updated) = 0 THEN
                RAISE EXCEPTION
                    'Expected follower response missing';
            END IF;

            v_updated := replace(
                v_updated, v_old, v_new
            );

        END IF;

        IF v_updated = v_definition THEN
            RAISE EXCEPTION
                'No changes prepared for %',
                v_signature;
        END IF;

        EXECUTE v_updated;

        RAISE NOTICE
            'Role-aware profile enabled: %',
            v_signature;

    END LOOP;
END;
$migration$;

-- Verify function authorization remains restricted.
DO $verification$
DECLARE
    v_signature TEXT;
    v_role TEXT;
BEGIN
    FOREACH v_signature IN ARRAY ARRAY[
        'public.community_get_student_profile(bigint,bigint)',
        'public.community_list_follows(bigint,text,integer)'
    ]
    LOOP
        IF NOT has_function_privilege(
            'tulinkup_backend',
            v_signature,
            'EXECUTE'
        ) THEN
            RAISE EXCEPTION
                'Backend execution permission missing';
        END IF;

        FOREACH v_role IN ARRAY ARRAY[
            'anon', 'authenticated'
        ]
        LOOP
            IF has_function_privilege(
                v_role,
                v_signature,
                'EXECUTE'
            ) THEN
                RAISE EXCEPTION
                    'Unauthorized function access: %',
                    v_role;
            END IF;
        END LOOP;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_proc
            WHERE oid = v_signature::regprocedure
              AND prosecdef = TRUE
        ) THEN
            RAISE EXCEPTION
                'Security definer protection missing';
        END IF;

    END LOOP;
END;
$verification$;

COMMIT;

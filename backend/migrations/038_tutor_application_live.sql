BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Allow genuine applications while retaining test records.
ALTER TABLE public.tutor_applications
    DROP CONSTRAINT tutor_applications_environment_check,
    ADD CONSTRAINT tutor_applications_environment_check
        CHECK (environment IN ('test', 'live'));

-- Isolate application revisions by environment.
ALTER TABLE public.tutor_applications
    DROP CONSTRAINT tutor_applications_tutor_user_id_revision_key,
    ADD CONSTRAINT tutor_applications_environment_revision_key
        UNIQUE (tutor_user_id, environment, revision);

DROP INDEX public.tutor_applications_open_idx;

CREATE UNIQUE INDEX tutor_applications_open_idx
ON public.tutor_applications(tutor_user_id, environment)
WHERE status IN (
    'draft',
    'submitted',
    'under_review',
    'information_required',
    'resubmitted'
);

-- Require the backend to select the application environment.
GRANT INSERT (environment)
ON public.tutor_applications
TO tulinkup_backend;

-- Switch existing application policies to the live environment.
-- Preserve their role assignments and other access conditions.
DO $$
DECLARE
    policy_record RECORD;
    statement TEXT;
    updated_count INTEGER := 0;
BEGIN
    FOR policy_record IN
        SELECT *
        FROM pg_catalog.pg_policies
        WHERE schemaname = 'public'
          AND tablename IN (
              'tutor_applications',
              'tutor_application_events',
              'tutor_application_reviews',
              'tutor_application_information_requests'
          )
    LOOP
        IF policy_record.roles
            <> ARRAY['tulinkup_backend']::name[]
        THEN
            RAISE EXCEPTION 'Unexpected application policy role';
        END IF;

        IF position(
            quote_literal('test') IN
            coalesce(policy_record.qual, '') ||
            coalesce(policy_record.with_check, '')
        ) = 0 THEN
            RAISE EXCEPTION 'Unexpected policy: %',
                policy_record.policyname;
        END IF;

        statement := format(
            'ALTER POLICY %I ON %I.%I',
            policy_record.policyname,
            policy_record.schemaname,
            policy_record.tablename
        );

        IF policy_record.qual IS NOT NULL THEN
            statement := statement || format(
                ' USING (%s)',
                replace(
                    policy_record.qual,
                    quote_literal('test'),
                    quote_literal('live')
                )
            );
        END IF;

        IF policy_record.with_check IS NOT NULL THEN
            statement := statement || format(
                ' WITH CHECK (%s)',
                replace(
                    policy_record.with_check,
                    quote_literal('test'),
                    quote_literal('live')
                )
            );
        END IF;

        EXECUTE statement;
        updated_count := updated_count + 1;
    END LOOP;

    IF updated_count <> 16 THEN
        RAISE EXCEPTION
            'Expected 16 application policies, found %',
            updated_count;
    END IF;
END;
$$;

-- Preserve existing trigger validation while enabling live records.
DO $$
DECLARE
    function_id REGPROCEDURE;
    definition TEXT;
BEGIN
    FOREACH function_id IN ARRAY ARRAY[
        'public.guard_tutor_application_revision_insert()'::regprocedure,
        'public.guard_application_information_transition()'::regprocedure
    ]
    LOOP
        definition := pg_get_functiondef(function_id);

        IF position(quote_literal('test') IN definition) = 0 THEN
            RAISE EXCEPTION 'Unexpected application trigger function';
        END IF;

        EXECUTE replace(
            definition,
            quote_literal('test'),
            quote_literal('live')
        );
    END LOOP;
END;
$$;

COMMENT ON TABLE public.tutor_applications IS
'Private tutor applications and historical sandbox revisions.';

-- Verify environment support.
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.tutor_applications'::regclass
AND conname IN (
    'tutor_applications_environment_check',
    'tutor_applications_environment_revision_key'
);

-- Verify RLS remains enabled.
SELECT tablename, rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
AND tablename IN (
    'tutor_applications',
    'tutor_application_events',
    'tutor_application_reviews',
    'tutor_application_information_requests'
);

COMMIT;

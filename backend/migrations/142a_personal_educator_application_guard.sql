-- Phase 142 compatibility fix: retain the live revision guard, permit only a verified learner's first application.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.guard_tutor_application_revision_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    previous_revision INTEGER;
    previous_status TEXT;
BEGIN
    IF NEW.environment <> 'live'
       OR NEW.status <> 'draft'
       OR NEW.submitted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Invalid tutor application revision';
    END IF;

    SELECT revision, status
    INTO previous_revision, previous_status
    FROM public.tutor_applications
    WHERE tutor_user_id = NEW.tutor_user_id
      AND environment = 'live'
    ORDER BY revision DESC
    LIMIT 1;

    IF NOT FOUND THEN
        IF NEW.revision <> 1 THEN
            RAISE EXCEPTION 'First application revision must be 1';
        END IF;
    ELSE
        IF NEW.revision <> previous_revision + 1
           OR previous_status <> 'superseded' THEN
            RAISE EXCEPTION 'Previous application must be superseded before resubmission';
        END IF;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE id = NEW.tutor_user_id
          AND account_status = 'active'
          AND (role = 'tutor' OR (role = 'student'
              AND email_verified_at IS NOT NULL
              AND NEW.revision = 1))
    ) THEN
        RAISE EXCEPTION 'Active tutor or verified learner access required';
    END IF;

    RETURN NEW;
END;
$$;

COMMIT;

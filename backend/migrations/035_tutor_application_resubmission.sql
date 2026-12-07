-- TuLinkUp Step 22A
-- Controlled tutor application resubmission.
-- Sandbox only. Validate in an isolated database before execution.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Permit a new draft revision only after the previous revision
-- has been superseded.

CREATE POLICY tutor_application_resubmission_insert
ON public.tutor_applications
FOR INSERT TO tulinkup_backend
WITH CHECK (
    environment = 'test'
    AND status = 'draft'
    AND submitted_at IS NULL
    AND revision > 1
    AND EXISTS (
        SELECT 1
        FROM public.tutor_applications previous
        WHERE previous.tutor_user_id = tutor_applications.tutor_user_id
          AND previous.revision = tutor_applications.revision - 1
          AND previous.environment = 'test'
          AND previous.status = 'superseded'
          AND previous.submitted_at IS NOT NULL
    )
    AND EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = tutor_user_id
          AND u.role = 'tutor'
          AND u.account_status = 'active'
    )
);

-- Record administrator superseding actions before the application
-- status transition.

CREATE POLICY tutor_application_superseded_event
ON public.tutor_application_events
FOR INSERT TO tulinkup_backend
WITH CHECK (
    event_type = 'superseded'
    AND EXISTS (
        SELECT 1
        FROM public.tutor_applications a
        WHERE a.id = application_id
          AND a.environment = 'test'
          AND a.status = 'information_required'
          AND a.tutor_user_id <> actor_user_id
    )
    AND EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = actor_user_id
          AND u.role = 'admin'
          AND u.account_status = 'active'
    )
);

-- Permit the controlled information_required -> superseded transition.

CREATE POLICY tutor_application_supersede_update
ON public.tutor_applications
FOR UPDATE TO tulinkup_backend
USING (
    environment = 'test'
    AND status = 'information_required'
)
WITH CHECK (
    environment = 'test'
    AND status = 'superseded'
    AND submitted_at IS NOT NULL
    AND EXISTS (
        SELECT 1
        FROM public.tutor_application_information_requests r
        WHERE r.application_id = tutor_applications.id
    )
    AND EXISTS (
        SELECT 1
        FROM public.tutor_application_events e
        JOIN public.users u ON u.id = e.actor_user_id
        WHERE e.application_id = tutor_applications.id
          AND e.event_type = 'superseded'
          AND u.role = 'admin'
          AND u.account_status = 'active'
          AND u.id <> tutor_applications.tutor_user_id
    )
);

-- Validate revision creation independently of the application service.

CREATE FUNCTION public.guard_tutor_application_revision_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
    previous_revision INTEGER;
    previous_status TEXT;
BEGIN
    IF NEW.environment <> 'test'
       OR NEW.status <> 'draft'
       OR NEW.submitted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Invalid tutor application revision';
    END IF;

    SELECT revision, status
    INTO previous_revision, previous_status
    FROM public.tutor_applications
    WHERE tutor_user_id = NEW.tutor_user_id
      AND environment = 'test'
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
          AND role = 'tutor'
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Active tutor access required';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_tutor_application_revision_insert
BEFORE INSERT ON public.tutor_applications
FOR EACH ROW
EXECUTE FUNCTION public.guard_tutor_application_revision_insert();

-- Replace the existing information-transition guard without
-- removing submitted-answer immutability.

CREATE OR REPLACE FUNCTION public.guard_application_information_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF NEW.tutor_user_id IS DISTINCT FROM OLD.tutor_user_id
       OR NEW.revision IS DISTINCT FROM OLD.revision
       OR NEW.questionnaire_version IS DISTINCT FROM OLD.questionnaire_version
       OR NEW.environment IS DISTINCT FROM OLD.environment THEN
        RAISE EXCEPTION 'Application identity is immutable';
    END IF;

    IF OLD.status = 'draft' THEN

        IF NEW.status NOT IN ('draft', 'submitted')
           OR NEW.environment <> 'test'
           OR OLD.submitted_at IS NOT NULL THEN
            RAISE EXCEPTION 'Invalid draft transition';
        END IF;

        IF NEW.status = 'draft'
           AND NEW.write_version <> OLD.write_version + 1 THEN
            RAISE EXCEPTION 'Invalid draft write version';
        END IF;

        IF NEW.status = 'submitted'
           AND NEW.write_version <> OLD.write_version THEN
            RAISE EXCEPTION 'Invalid submission write version';
        END IF;

        RETURN NEW;
    END IF;

    IF NEW.answers IS DISTINCT FROM OLD.answers
       OR NEW.declared IS DISTINCT FROM OLD.declared
       OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
        RAISE EXCEPTION 'Submitted application content is immutable';
    END IF;

    IF OLD.status IN ('submitted', 'under_review', 'resubmitted')
       AND NEW.status = 'information_required' THEN

        IF OLD.environment <> 'test'
           OR NEW.write_version <> OLD.write_version + 1
           OR NOT EXISTS (
               SELECT 1
               FROM public.tutor_application_information_requests r
               WHERE r.application_id = OLD.id
           ) THEN
            RAISE EXCEPTION 'Invalid information request transition';
        END IF;

        RETURN NEW;
    END IF;

    IF OLD.status = 'information_required'
       AND NEW.status = 'superseded' THEN

        IF OLD.environment <> 'test'
           OR NEW.write_version <> OLD.write_version
           OR NOT EXISTS (
               SELECT 1
               FROM public.tutor_application_information_requests r
               WHERE r.application_id = OLD.id
           )
           OR NOT EXISTS (
               SELECT 1
               FROM public.tutor_application_events e
               JOIN public.users u ON u.id = e.actor_user_id
               WHERE e.application_id = OLD.id
                 AND e.event_type = 'superseded'
                 AND u.role = 'admin'
                 AND u.account_status = 'active'
                 AND u.id <> OLD.tutor_user_id
           ) THEN
            RAISE EXCEPTION 'Invalid superseding transition';
        END IF;

        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Application transition not permitted';
END;
$$;

COMMIT;

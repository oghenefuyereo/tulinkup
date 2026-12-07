-- Sandbox tutor application service permissions.
-- Requires migration 024.
-- Validate in an isolated database before deployment.

GRANT SELECT ON public.tutor_applications
TO tulinkup_backend;

GRANT INSERT (tutor_user_id, revision, answers, declared)
ON public.tutor_applications TO tulinkup_backend;

GRANT UPDATE (answers, declared, status, updated_at, submitted_at)
ON public.tutor_applications TO tulinkup_backend;

GRANT INSERT (application_id, actor_user_id, event_type)
ON public.tutor_application_events TO tulinkup_backend;

GRANT USAGE ON SEQUENCE
    public.tutor_applications_id_seq,
    public.tutor_application_events_id_seq
TO tulinkup_backend;

CREATE POLICY tutor_applications_backend_select
ON public.tutor_applications
FOR SELECT TO tulinkup_backend
USING (environment = 'test');

CREATE POLICY tutor_applications_backend_insert
ON public.tutor_applications
FOR INSERT TO tulinkup_backend
WITH CHECK (
    environment = 'test'
    AND status = 'draft'
    AND revision = 1
    AND submitted_at IS NULL
);

CREATE POLICY tutor_applications_backend_update
ON public.tutor_applications
FOR UPDATE TO tulinkup_backend
USING (
    environment = 'test'
    AND status = 'draft'
)
WITH CHECK (
    environment = 'test'
    AND status IN ('draft', 'submitted')
);

CREATE POLICY tutor_application_events_backend_insert
ON public.tutor_application_events
FOR INSERT TO tulinkup_backend
WITH CHECK (
    event_type IN ('draft_created', 'draft_saved', 'submitted')
    AND EXISTS (
        SELECT 1
        FROM public.tutor_applications AS a
        WHERE a.id = application_id
          AND a.tutor_user_id = actor_user_id
          AND a.environment = 'test'
    )
);

-- Sandbox application review history.
-- Apply only after isolated authorization testing.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

GRANT SELECT (
    id,
    application_id,
    reviewer_user_id,
    private_notes,
    created_at
)
ON public.tutor_application_reviews
TO tulinkup_backend;

CREATE POLICY tutor_application_private_note_select
ON public.tutor_application_reviews
FOR SELECT TO tulinkup_backend
USING (
    private_notes IS NOT NULL
    AND EXISTS (
        SELECT 1
        FROM public.tutor_applications a
        WHERE a.id = application_id
          AND a.environment = 'test'
          AND a.status <> 'draft'
          AND a.submitted_at IS NOT NULL
    )
);

GRANT SELECT (
    id,
    application_id,
    actor_user_id,
    event_type,
    created_at
)
ON public.tutor_application_events
TO tulinkup_backend;

CREATE POLICY tutor_application_history_select
ON public.tutor_application_events
FOR SELECT TO tulinkup_backend
USING (
    EXISTS (
        SELECT 1
        FROM public.tutor_applications a
        WHERE a.id = application_id
          AND a.environment = 'test'
          AND a.status <> 'draft'
          AND a.submitted_at IS NOT NULL
    )
);

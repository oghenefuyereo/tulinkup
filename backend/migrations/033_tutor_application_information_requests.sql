-- Sandbox-only tutor-facing feedback, separate from private review notes.
-- Apply in a transaction after isolated validation.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.tutor_application_information_requests (
    application_id BIGINT PRIMARY KEY REFERENCES public.tutor_applications(id) ON DELETE RESTRICT,
    reviewer_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    feedback TEXT NOT NULL CHECK (length(btrim(feedback)) BETWEEN 1 AND 4000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.tutor_application_information_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_application_information_requests FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT (application_id, feedback, created_at), INSERT (application_id, reviewer_user_id, feedback)
ON public.tutor_application_information_requests TO tulinkup_backend;
CREATE POLICY information_request_read ON public.tutor_application_information_requests
FOR SELECT TO tulinkup_backend USING (EXISTS (
    SELECT 1 FROM public.tutor_applications a WHERE a.id = application_id
    AND a.environment = 'test' AND a.submitted_at IS NOT NULL
));
CREATE POLICY information_request_insert ON public.tutor_application_information_requests
FOR INSERT TO tulinkup_backend WITH CHECK (
    EXISTS (SELECT 1 FROM public.tutor_applications a WHERE a.id = application_id
        AND a.environment = 'test' AND a.submitted_at IS NOT NULL
        AND a.status IN ('submitted','under_review','resubmitted')
        AND a.tutor_user_id <> reviewer_user_id)
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = reviewer_user_id
        AND u.role = 'admin' AND u.account_status = 'active')
);
-- State transition and event permissions intentionally deferred until the
-- transactional service and revision concurrency rules are implemented.

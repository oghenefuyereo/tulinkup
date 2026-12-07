-- Sandbox-only append-only private application notes.
-- Apply only after isolated migration and authorization testing.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

GRANT INSERT (application_id, reviewer_user_id, private_notes)
ON public.tutor_application_reviews TO tulinkup_backend;
GRANT USAGE ON SEQUENCE public.tutor_application_reviews_id_seq TO tulinkup_backend;

CREATE POLICY tutor_application_private_note_insert
ON public.tutor_application_reviews FOR INSERT TO tulinkup_backend
WITH CHECK (
  private_notes IS NOT NULL AND length(btrim(private_notes)) BETWEEN 1 AND 10000
  AND tutor_feedback IS NULL
  AND EXISTS (
    SELECT 1 FROM public.tutor_applications a
    WHERE a.id = application_id AND a.environment = 'test'
      AND a.status IN ('submitted','under_review','resubmitted')
      AND a.submitted_at IS NOT NULL AND a.tutor_user_id <> reviewer_user_id
  )
  AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = reviewer_user_id
      AND u.role = 'admin' AND u.account_status = 'active'
  )
);

CREATE POLICY tutor_application_private_note_event
ON public.tutor_application_events FOR INSERT TO tulinkup_backend
WITH CHECK (
  event_type = 'review_note_added'
  AND EXISTS (
    SELECT 1 FROM public.tutor_applications a
    WHERE a.id = application_id AND a.environment = 'test'
      AND a.status IN ('submitted','under_review','resubmitted')
      AND a.submitted_at IS NOT NULL AND a.tutor_user_id <> actor_user_id
  )
  AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = actor_user_id
      AND u.role = 'admin' AND u.account_status = 'active'
  )
);

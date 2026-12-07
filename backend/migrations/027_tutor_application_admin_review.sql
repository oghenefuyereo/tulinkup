-- Sandbox review access events only. Existing tutor policies remain intact.
CREATE POLICY tutor_application_events_admin_access
ON public.tutor_application_events FOR INSERT TO tulinkup_backend
WITH CHECK (
  event_type = 'review_accessed'
  AND EXISTS (SELECT 1 FROM public.tutor_applications a
    WHERE a.id = application_id AND a.environment = 'test'
      AND a.status <> 'draft' AND a.submitted_at IS NOT NULL
      AND a.tutor_user_id <> actor_user_id)
  AND EXISTS (SELECT 1 FROM public.users u
    WHERE u.id = actor_user_id AND u.role = 'admin'
      AND u.account_status = 'active')
);

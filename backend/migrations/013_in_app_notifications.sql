-- Apply to the configured staging database before deploying the backend.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TABLE public.in_app_notifications (
  id uuid PRIMARY KEY,
  recipient_user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 300),
  event_type text NOT NULL CHECK (event_type IN ('tutor_approved', 'tutor_rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  CHECK (read_at IS NULL OR read_at >= created_at)
);
CREATE INDEX in_app_notifications_recipient_idx
  ON public.in_app_notifications (scope, recipient_user_id, created_at DESC, id DESC);
CREATE INDEX in_app_notifications_unread_idx
  ON public.in_app_notifications (scope, recipient_user_id)
  WHERE read_at IS NULL;
ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.in_app_notifications FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT ON public.in_app_notifications TO tulinkup_backend;
GRANT INSERT (id, recipient_user_id, scope, event_type) ON public.in_app_notifications TO tulinkup_backend;
GRANT UPDATE (read_at) ON public.in_app_notifications TO tulinkup_backend;
CREATE POLICY in_app_notifications_backend_select ON public.in_app_notifications
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY in_app_notifications_backend_insert ON public.in_app_notifications
  FOR INSERT TO tulinkup_backend WITH CHECK (read_at IS NULL);
CREATE POLICY in_app_notifications_backend_update ON public.in_app_notifications
  FOR UPDATE TO tulinkup_backend USING (true) WITH CHECK (true);
COMMIT;

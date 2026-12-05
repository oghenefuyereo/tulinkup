-- Booking notification outbox. Apply separately after reviewing the migration.
BEGIN;
CREATE TABLE public.booking_email_queue (
  id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 300),
  recipient_user_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
  payload jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  last_error_code text,
  CHECK ((status = 'processing') = (lease_token IS NOT NULL)),
  CHECK ((status = 'processing') = (lease_expires_at IS NOT NULL)),
  CHECK ((status IN ('sent', 'failed', 'skipped')) = (completed_at IS NOT NULL)),
  CHECK ((status IN ('pending', 'processing')) = (payload IS NOT NULL))
);
CREATE INDEX booking_email_ready_idx
ON public.booking_email_queue (scope, available_at, created_at)
WHERE status IN ('pending', 'processing');

ALTER TABLE public.booking_email_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_email_queue
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT ON public.booking_email_queue TO tulinkup_backend;
GRANT INSERT (id, scope, recipient_user_id, payload)
ON public.booking_email_queue TO tulinkup_backend;
GRANT UPDATE (payload, status, attempt_count, available_at,
  lease_token, lease_expires_at, completed_at, last_error_code)
ON public.booking_email_queue TO tulinkup_backend;
CREATE POLICY booking_email_backend_select
ON public.booking_email_queue FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY booking_email_backend_insert
ON public.booking_email_queue FOR INSERT TO tulinkup_backend
WITH CHECK (status = 'pending' AND attempt_count = 0);
CREATE POLICY booking_email_backend_update
ON public.booking_email_queue FOR UPDATE TO tulinkup_backend
USING (true) WITH CHECK (true);
COMMIT;

-- Persistent session reminder deduplication ledger.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.session_reminders (
  id uuid PRIMARY KEY,

  scope text NOT NULL
    CHECK (length(scope) BETWEEN 1 AND 300),

  session_type text NOT NULL
    CHECK (session_type IN ('one_on_one', 'group')),

  session_reference_id bigint NOT NULL
    CHECK (session_reference_id > 0),

  recipient_user_id bigint NOT NULL
    REFERENCES public.users(id)
    ON DELETE CASCADE,

  scheduled_at timestamptz NOT NULL,

  reminder_minutes integer NOT NULL
    CHECK (reminder_minutes IN (1440, 60, 15)),

  channel text NOT NULL
    CHECK (channel IN ('email', 'in_app')),

  created_at timestamptz NOT NULL DEFAULT now(),

  CHECK (
    (reminder_minutes = 1440 AND channel = 'email')
    OR reminder_minutes = 60
    OR (reminder_minutes = 15 AND channel = 'in_app')
  ),

  CONSTRAINT session_reminders_unique_delivery
    UNIQUE (
      scope,
      session_type,
      session_reference_id,
      recipient_user_id,
      scheduled_at,
      reminder_minutes,
      channel
    )
);

ALTER TABLE public.session_reminders
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.session_reminders
FROM PUBLIC, anon, authenticated,
service_role, tulinkup_backend;

GRANT SELECT ON public.session_reminders
TO tulinkup_backend;

GRANT INSERT (
  id,
  scope,
  session_type,
  session_reference_id,
  recipient_user_id,
  scheduled_at,
  reminder_minutes,
  channel
)
ON public.session_reminders
TO tulinkup_backend;

CREATE POLICY session_reminders_backend_select
ON public.session_reminders
FOR SELECT TO tulinkup_backend
USING (true);

CREATE POLICY session_reminders_backend_insert
ON public.session_reminders
FOR INSERT TO tulinkup_backend
WITH CHECK (true);

ALTER TABLE public.in_app_notifications
  DROP CONSTRAINT in_app_notifications_event_type_check,
  ADD CONSTRAINT in_app_notifications_event_type_check
  CHECK (event_type IN (
    'tutor_approved',
    'tutor_rejected',
    'booking_requested_student',
    'booking_requested_tutor',
    'booking_accepted_student',
    'booking_accepted_tutor',
    'booking_declined_student',
    'booking_declined_tutor',
    'booking_cancelled_student',
    'booking_cancelled_tutor',
    'booking_completed_student',
    'booking_completed_tutor',
    'session_reminder_60_student',
    'session_reminder_60_tutor',
    'session_reminder_15_student',
    'session_reminder_15_tutor'
  ));

COMMIT;

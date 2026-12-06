-- Upgrade databases that already applied preliminary migration 015.
-- Keep both session notification feature flags disabled during the rollout.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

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
    'session_reminder_15_tutor',
    'classroom_started_student',
    'classroom_student_joined_tutor',
    'session_missed_student',
    'session_missed_tutor'
  ));

-- Provision one owner origin per database through the migration operator.
CREATE TABLE public.session_notification_owner (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 300)
);

ALTER TABLE public.booking_email_queue
  ADD COLUMN reminder_id uuid REFERENCES public.session_reminders(id) ON DELETE SET NULL,
  ADD CONSTRAINT booking_email_reminder_identity CHECK (reminder_id IS NULL OR reminder_id = id);
GRANT INSERT (reminder_id) ON public.booking_email_queue TO tulinkup_backend;

CREATE TABLE public.session_attendance_rooms (
  room_name text PRIMARY KEY,
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 300),
  session_type text NOT NULL CHECK (session_type IN ('one_on_one', 'group')),
  session_reference_id bigint NOT NULL CHECK (session_reference_id > 0),
  scheduled_at timestamptz NOT NULL,
  closes_at timestamptz NOT NULL CHECK (closes_at > scheduled_at),
  observed_finished_at timestamptz,
  last_observed_join_at timestamptz,
  finalized_at timestamptz
);

CREATE INDEX session_attendance_rooms_pending
  ON public.session_attendance_rooms (scope, closes_at)
  WHERE finalized_at IS NULL AND observed_finished_at IS NOT NULL;

CREATE TABLE public.session_attendance (
  room_name text NOT NULL REFERENCES public.session_attendance_rooms(room_name),
  user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL,
  PRIMARY KEY (room_name, user_id)
);

ALTER TABLE public.session_notification_owner ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_attendance_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_attendance ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.session_notification_owner, public.session_attendance_rooms,
  public.session_attendance FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT ON public.session_notification_owner, public.session_attendance_rooms,
  public.session_attendance TO tulinkup_backend;
GRANT INSERT (room_name, scope, session_type, session_reference_id, scheduled_at, closes_at)
  ON public.session_attendance_rooms TO tulinkup_backend;
GRANT UPDATE (observed_finished_at, last_observed_join_at, finalized_at) ON public.session_attendance_rooms TO tulinkup_backend;
GRANT INSERT (room_name, user_id, joined_at) ON public.session_attendance TO tulinkup_backend;

CREATE POLICY session_notification_owner_read ON public.session_notification_owner
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY session_attendance_rooms_read ON public.session_attendance_rooms
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY session_attendance_rooms_insert ON public.session_attendance_rooms
  FOR INSERT TO tulinkup_backend WITH CHECK (finalized_at IS NULL);
CREATE POLICY session_attendance_rooms_finalize ON public.session_attendance_rooms
  FOR UPDATE TO tulinkup_backend USING (finalized_at IS NULL) WITH CHECK (true);
CREATE POLICY session_attendance_read ON public.session_attendance
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY session_attendance_insert ON public.session_attendance
  FOR INSERT TO tulinkup_backend WITH CHECK (true);

-- The new key covers all frontend origins. A collision aborts the upgrade
-- and retains the preliminary constraint and all existing records.
ALTER TABLE public.session_reminders
  DROP CONSTRAINT session_reminders_unique_delivery,
  ADD CONSTRAINT session_reminders_unique_delivery
    UNIQUE (
      session_type,
      session_reference_id,
      recipient_user_id,
      scheduled_at,
      reminder_minutes,
      channel
    );

COMMIT;

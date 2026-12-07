BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.in_app_notifications
  DROP CONSTRAINT in_app_notifications_event_type_check,
  ADD CONSTRAINT in_app_notifications_event_type_check
  CHECK (event_type IN (
    'account_suspended',
    'account_removed',
    'account_reactivated',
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

COMMIT;

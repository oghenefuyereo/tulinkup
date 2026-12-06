# Step 18 session reminders and classroom notifications

Private bookings and group classes use the same reminder schedule.

| Reminder | Delivery | Time remaining when queued or sent |
| --- | --- | --- |
| 24 hours | Email | More than 23 hours, up to 24 hours |
| 1 hour | Email and in-app | More than 45 minutes, up to 60 minutes |
| 15 minutes | In-app | More than 0 minutes, up to 15 minutes |

The worker scans every 30 seconds after the previous cycle finishes. Private booking wall-clock times use America/Toronto, including daylight saving time. Group classes use their stored timestamps. A rescheduled session can receive reminders for its new start time.

Discovery finds candidates. A booking transaction then locks the classroom, tutor approval, relevant accounts, and group enrollments. It checks current session status, timing, pricing, and payment before reserving a reminder and inserting the notification into the existing outbox or in-app inbox. The unique key protects concurrent replicas and survives a change of delivery owner. Email checks eligibility and the destination address again on each attempt and uses the outbox job ID as the provider idempotency key. Provider dispatch follows the database check, so changes made after that check can race with provider acceptance.

## Classroom activity and attendance

The classroom-start transaction registers the room and queues in-app notices for eligible students. The tutor receives one in-app notice per eligible student when LiveKit verifies that the student established a media connection. Reconnects and webhook retries share the same attendance record.

After the classroom access window and a 10-minute webhook settling period, the worker can report that it has no record of a participant joining. This requires a verified room-finished event at least 15 minutes after the scheduled start and verified attendance by a participant in the opposite role. If someone joined after the last observed room closure, the worker waits for a newer closure. Sessions with no tracked room or insufficient evidence are left alone. Notices describe the attendance record and do not change booking, enrollment, payment, or account status. LiveKit retries webhook deliveries but can abandon them, so the attendance notices are informational. [LiveKit webhooks and events](https://docs.livekit.io/intro/basics/rooms-participants-tracks/webhooks-events/)

The webhook is `POST /api/live-sessions/webhook` on the backend. It accepts bounded, uncompressed `application/webhook+json` and verifies the raw body and authorization header with the LiveKit SDK. Unknown rooms, unrelated participant identities, and events outside the room's attendance window do not produce student-join notices. Rooms enter attendance tracking when they start after the attendance feature is enabled.

## Follow the code

| Feature | Where to start |
| --- | --- |
| Pricing | `backend/src/utils/pricing.js` contains the pricing rules. `getPricingConfig` loads settings when called and accepts the transaction client from its caller. |
| Scheduled reminders | `backend/src/server.js` starts and stops `sessionReminderWorker.js`. The worker uses `sessionReminderDiscoveryService.js` to find candidates and `sessionReminderDeliveryService.js` to check and queue them. Edit the timing rules in `sessionReminderTiming.js`. |
| Eligibility and duplicate prevention | `sessionNotificationEligibilityService.js` locks the relevant records and reuses the pricing and tutor-approval checks. `sessionReminderService.js` reserves a delivery in the reminder ledger, whose unique key migration 016 makes independent of the frontend origin, before the transaction inserts the email or in-app notice. |
| Email delivery | `bookingEmailQueueService.js` queues the existing email format. `bookingEmailWorker.js` checks the recipient and asks the delivery service to recheck the session before calling the email provider. |
| Classroom opened | `liveSessionController.js` calls `registerClassroomStart` on the transition from scheduled to live. The room registration and eligible students' notices commit together. |
| Student joined | `liveKitWebhookRoutes.js` authenticates the signed event before calling `sessionAttendanceService.js`. The attendance insert distinguishes a student's first recorded join from retries and reconnects. |
| Missed session | `notifyMissedSessions` checks that the room closed, waits for delayed webhooks, and looks up who joined before writing a notice and marking the room processed. |
| Notification bell | `frontend/src/components/notifications/NotificationBell.js` displays the event type, uses the existing read endpoint, and links each recipient to their dashboard. |

## Demonstrate locally

Run the focused integration suite from `backend` after provisioning the fresh local database described below. It uses synthetic inboxes, signed webhook fixtures, and an adjustable clock, so the demonstration can cover every reminder window and the missed-session delay in one run.

```sh
node --test --test-concurrency=1 tests/sessionNotifications.integration.test.js
```

1. Show a private booking and a group class entering the three reminder windows. Point out that the one-hour reminder appears in both channels and that two workers still reserve one delivery per recipient and channel.
2. Show the outbox test cancelling a booking and refunding a group enrollment after queuing. The provider receives only the jobs whose sessions, recipients, and delivery windows are still eligible.
3. Show the classroom start notice before any student connects. An unrelated identity or a request whose body no longer matches its signature adds no attendance. A valid student join adds one record and notifies the tutor. Replaying it leaves the count unchanged.
4. Show the verified room-close event and advance the test clock beyond the access window and webhook settling period. The group fixture reports a student's missing attendance and the private fixture reports a tutor's missing attendance. No notice appears before the required evidence is available.
5. In an approved local or staging UI smoke test, sign in as each role, open the bell, mark an item as read, and follow its dashboard link. The focused integration suite verifies the data behind the bell using the backend notification records.

## Configuration

| Backend variable | Purpose |
| --- | --- |
| `SESSION_REMINDER_SCHEDULER_ENABLED` | Set to `true` to run scheduled reminders and, when attendance is enabled, missed-session processing. Defaults to off. |
| `LIVEKIT_ATTENDANCE_ENABLED` | Set to `true` to track newly started classrooms, accept signed attendance webhooks, and send activity notices. Defaults to off. |
| `FRONTEND_URL` | Existing canonical frontend origin. Its normalized origin must match the owner row and is also used by the notification inbox and email outbox. |
| `EMAIL_ENABLED` | Existing email switch. Set to `true` for the email channels and configure `RESEND_API_KEY` and `EMAIL_FROM`, plus optional `EMAIL_REPLY_TO`. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Existing classroom configuration. Select the corresponding signing key when configuring the webhook. |

## Rollout

Hosted Supabase has applied and verified migration 016 after preliminary migration 015. The three new tables and the outbox `reminder_id` column exist, the reminder unique constraint excludes `scope`, and the singleton delivery owner is `https://tulinkup-staging.vercel.app`. Keep both feature flags off until the approved rollout.

1. For a fresh database, verify that migrations 010, 013, and 014 are applied, then apply `015_session_reminders.sql` followed by `016_session_notifications_upgrade.sql` as the database migration operator. For a database with preliminary 015 already applied, verify that no reminder rows collide under the cross-origin unique key before applying 016. Coordinate the rollout so only backends running the revised email worker can claim reminder jobs when the scheduler is enabled.
2. Keep both new flags off. Use separate databases and LiveKit projects for independently enabled environments. When staging and production share data, give the database one delivery owner and leave the other environment's flags off. For staging validation against a copy, use synthetic bookings and controlled recipients, with outbound email disabled unless testing the email channel.
3. When the owner table is empty, the database operator provisions one canonical frontend origin before enablement. The application role can read this value. Use the actual approved origin in place of the example.

   ```sql
   INSERT INTO public.session_notification_owner (scope)
   VALUES ('https://frontend.example');
   ```

4. Deploy the frontend bell and backend while the flags are off. Configure LiveKit to deliver signed events to the owner's backend webhook endpoint. Enable attendance and verify classroom-start, signed student-join, and finalization behavior using synthetic sessions. Enable the scheduler and email channels only after the smoke tests and release approval.
5. To pause, set `SESSION_REMINDER_SCHEDULER_ENABLED=false` on all replicas. Set `LIVEKIT_ATTENDANCE_ENABLED=false` if classroom activity should also stop. Pending reminder jobs require the scheduler switch at dispatch and can be skipped during the pause. For an ownership change, stop the existing owner before editing the row, then enable the new owner. Previously reserved deliveries remain deduplicated.

## Local validation

Run the backend with `node --test --test-concurrency=1 tests/*.test.js` from `backend`. Set `DIDIT_TEST_SOCKET` to the absolute Unix socket directory for the disposable Didit fixture on port 55439. Set `SESSION_NOTIFICATION_TEST_SOCKET` to a local Unix socket directory on port 55439 with a fresh `tulinkup_session_reminder_test` database, the test user `messaging_test_admin`, and the roles `tulinkup_backend`, `anon`, `authenticated`, and `service_role`. The session notification suite refuses to bootstrap a database whose public schema already has tables. It loads migrations 010, 013, 014, 015, and 016 in order into its synthetic schema, exercises the backend role, and uses synthetic email delivery and LiveKit signatures.

Run `node --test tests/*.test.cjs` and `npm run build` from `frontend`. If the local runner blocks the Turbopack worker socket, `npm run build -- --webpack` can validate the production build.

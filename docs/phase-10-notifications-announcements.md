# TuLinkUp Phase 10 — notifications and announcements

Status: implemented in source, local verification complete; live staging and provider delivery still need verification. No deployment was made.

## Audit and implementation

Baseline: `TuLinkUp-Full-Codebase-Phase9-20261218.zip` (migration 127 and both gradebooks). The existing migrations 013–093 provide a scoped in-app bell, unread counts and mark-as-read endpoints; migration 102 connects course live sessions and enrolled learners to the Meetings notification infrastructure. Its 60-minute and 15-minute meeting reminders already use the existing meeting email templates, discovery/queue/delivery worker and provider settings. Phase 10 does not create another meeting job or copy those email templates.

- Instructors publish text announcements from the published course overview. Only owners can post. Currently enrolled, active, visible learners get an in-app notification; future enrollees can read existing announcements but are not spammed with earlier notifications. A client-generated ID makes retries idempotent, and 20 posts per course/scope per 24 hours are allowed. Announcements are immutable in this release.
- Instructors can set, change or clear dates for active assignment, project and final-project versions. Dates are shown on the overview and lesson screen. The existing course worker scans each minute for deadlines within 24 hours. Learners with an unsubmitted task, requested revision, or failed manual grade eligible for retry receive one reminder per activity/due date. Pending submitted or passed work and completed courses are excluded. Deadlines are informational; they do not block late submissions, change completion rules or apply to quizzes. Dates are entered in the instructor's local timezone and stored as timestamptz.
- Publishing a manual grade or requesting a revision produces one private in-app notification per submission and event, inside the same database transaction. Self-scored quizzes already return their results immediately and do not generate additional grade notifications.
- A new course certificate produces one completion notification, using the current Phase 9 eligibility logic unchanged. Existing awards are not backfilled.
- Makeup requests notify the instructor, and scheduling/rescheduling, decline and completion notify the learner. A scheduled makeup reminder reaches both parties in the hour before it starts. Phase 9 makeups remain instructor-arranged, not automatically provisioned Meetings rooms.
- The existing bell and scoped list/read endpoints are reused, with safe course links. The proxy forwards only the course ID needed for navigation; no grades, makeup notes, announcement text or private feedback are included in notifications. The original course/gradebook authorizations still govern opened links.
- Migration 128 extends the existing notification constraint and adds nullable course metadata, a partial uniqueness index for idempotent delivery, two private RLS-enabled tables and narrowly granted course RPCs. Transactional triggers do not run retroactively. All course events are scoped to the published course's environment. The existing course media worker lifecycle performs batched notification scans independently of media reconciliation failures. No new runtime dependencies, environment variables or provider credentials are required.

## Delivery scope and known limitations

New non-meeting course events are **in-app only**. The existing live-class email and in-app reminders remain as configured. No new course-specific email queue/templates or external email/push delivery have been introduced: the existing meeting templates and queue are specific to meeting records, and repurposing them for grades, announcements or personal instructor-arranged makeups could create incorrect meeting links or duplicate sends. If desired, add a separate opt-in course email integration later using the established email rendering/provider layer. Existing Meetings notifications may also appear if a tutor independently creates a meeting for a makeup; the personal makeup reminder is a separate event, not linked to that room.

The worker only sends reminders within their future window; if the backend is down for the entire window, it does not send stale reminders when restarted. Worker retries and concurrent instance scans are idempotent. Reminder delivery is periodic, not guaranteed to the exact minute; large cohorts may take multiple 500-row batches. A previously sent reminder remains in notification history after changed/removed deadlines. Announcements and deadlines are managed on published courses, and deadlines attach to the active immutable activity version (set again if replaced). Announcement edit/delete, notification preferences, new email or mobile push, automated makeup room creation and historical notification backfill were not added. No Phase 9 business logic was replaced.

## Verification

- Backend non-integration unit tests: 1,729 passed, zero failed (four new Phase 10 tests).
- Frontend tests: 501 passed, five failed. The same existing five `profileAccess.test.cjs` failures were documented in Phase 9 (mock missing `./courses/CoursePortfolio`). The new proxy test passed.
- ESLint on changed frontend modules: passed. Next.js production build: passed.
- Isolated PostgreSQL-compatible PGlite fixture: migrations 100, 101, 127 and 128 applied successfully, with 013 and the preserved 093 notification constraint; 50 behavioral and grant assertions passed. This fixture intentionally simplifies external auth and meeting dependencies. It is not a full Supabase migration-chain or live provider test.
- Rollback-only actual-staging test provided: `backend/tests/courses/128_course_notifications_assertions.sql`. Requires a real approved/available staging tutor and the complete migrated schema. It was not executed against Supabase here. External provider calls, real auth/browser flows and deployed reminder delivery are still unverified.

## Safe installation on existing release/staging

The full archive includes `phase10-update.patch` generated directly against the exact Phase 9 archive. Use the patch, not a full overwrite. The Git worktree pointer is omitted from the new full archive. Keep your existing repo, .env files, Vercel/Render projects, and unrelated changes.

On macOS Terminal, assuming the ZIP is downloaded to Downloads:

```bash
cd ~/Developer/tulinkup-deployment
git branch --show-current
git status --short
# Expected branch: release/staging. Stop if different.
# Review any staged changes first; do not commit unrelated work.
mkdir -p ~/Downloads/tulinkup-phase10
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-Phase10-20261218.zip -d ~/Downloads/tulinkup-phase10
git apply --check ~/Downloads/tulinkup-phase10/phase10-update.patch
git apply --index ~/Downloads/tulinkup-phase10/phase10-update.patch
git diff --cached --stat
git diff --cached --check
```

If the check fails, STOP and inspect the divergence. Do not use force, reset, or overwrite local files. Your existing unrelated TutorCommunityProfile.js edit is not part of this patch. If you have other staged changes, unstage only those unrelated paths before committing (without discarding edits).

### Supabase staging first

Use the same privileged staging migration procedure as Phase 9. Back up the staging database and ensure migration 127 is already applied. In Supabase SQL Editor, run the full contents of `backend/migrations/128_course_notifications.sql` exactly once. Expect success/no rows. Do not rerun 127 or replay earlier migrations. Then run `backend/tests/courses/128_course_notifications_assertions.sql` in the staging SQL Editor. Expected final result: `Phase 128 assertions passed` (test changes roll back). Run the 127 assertions and existing course migration tests as appropriate; do not push if assertions fail. If using psql already configured for staging, the equivalents are:

```bash
psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f backend/migrations/128_course_notifications.sql
psql "$STAGING_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f backend/tests/courses/128_course_notifications_assertions.sql
```

Do not expose the staging URL or credentials in chat or shell history. Use only your existing staging database connection, not production.

### Local tests and push (only when you choose)

```bash
(cd backend && npm ci && node --test $(find tests -name '*.test.js' ! -name '*.integration.test.js' | sort))
(cd frontend && npm ci && node --test tests/course-*.test.mjs)
(cd frontend && npm run build)
git status --short
git diff --cached --stat
git commit -m "Implement Phase 10 course notifications and announcements"
git push origin release/staging
```

The push can trigger configured auto-deploys. Confirm staging targets before pushing. Keep the existing environment values unchanged: backend `COURSES_ENABLED=true`, frontend `NEXT_PUBLIC_COURSES_ENABLED=true`, backend `MEETINGS_ENABLED=true` and `MEETINGS_NOTIFICATIONS_ENABLED=true` for live reminders (and existing email settings for meeting email). The configured frontend origin must match the course publication scope. Render's existing Node server starts the course worker when courses are enabled; no cron job is needed. Verify the new commit on your existing Render staging service; deploy it before the Vercel staging frontend where possible. Vercel uses the same API_URL and public flags; rebuild to include frontend changes. Do not deploy production or promote until staging checks pass.

### End-to-end checklist

1. Instructor and two enrolled students: publish an announcement, refresh/retry, check one notification per student and no outsider access.
2. Set a deadline 30 minutes ahead; leave one task unsubmitted and submit the other. Wait at least a minute and verify only outstanding work gets a reminder. Change and clear the deadline; verify no further reminders for removed date.
3. Grade work, request revision for another submission, and complete the course. Verify private notifications and certificate eligibility; click through from the bell and mark read.
4. Create a missed live session and submit a makeup request. Test schedule/reschedule, decline (separate request), complete, and the upcoming makeup reminder. Verify instructor and learner recipient targeting.
5. Confirm an upcoming normal live course meeting gets the established 60/15-minute notifications, and existing email delivery when configured, without duplicates.
6. Verify Render worker logs and that unrelated tutoring, meetings, community, campus, careers, gradebooks and profile workflows continue operating.

To repeat the isolated local database verification:
```bash
CODEBASE="$PWD"
mkdir -p /tmp/tulinkup-phase10-test
cp backend/tests/courses/phase10-local-smoke.mjs /tmp/tulinkup-phase10-test/
(cd /tmp/tulinkup-phase10-test && npm install --no-audit --no-fund @electric-sql/pglite && node phase10-local-smoke.mjs "$CODEBASE")
```

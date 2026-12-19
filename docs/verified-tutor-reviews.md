# Verified tutor reviews — migration 134

## What changed
- Completed one-on-one bookings and completed group classes with recorded attendance are eligible. The student must own the booking/enrollment; the tutor must be active and approved. Future, cancelled, accepted, ongoing or unrelated sessions are not eligible. Group attendance is an existing attended enrollment or a verified scoped attendance-room record.
- One review per student, session type and session ID in the deployment scope. A retry or edit updates the same record. Five integer stars and a 1–800-character comment are required. Tutor identity comes from the database, not the payload. Ordinary meetings and course live classes are excluded; course reviews remain in Phase 13.
- Verified reviews appear in the public tutor Reviews tab and in the tutor's own profile. Both tutor APIs use the scoped aggregate (one decimal place) and count visible reviews only; search cards use their existing rating display. Public review identity is "Verified student"; no student or session identifiers are returned. Tutors can reply and edit their reply, but not the rating or comment.
- Students and tutors can report visible reviews (one report per account per review). Administrators with the existing reviews.delete permission (including super admins) can see reported/all/hidden reviews, hide, restore or dismiss reports with a required reason. Moderation actions are retained in the database. Existing MFA-backed administrator session checks are repeated inside the admin transaction.
- Review reminders are in-app bell notifications, one per eligible, unreviewed session in the past 14 days, batches of 100 using the existing 30-second session reminder worker and scope owner. Requires SESSION_REMINDER_SCHEDULER_ENABLED=true and the existing session_notification_owner row to match FRONTEND_URL. Existing LiveKit attendance recording must be enabled/configured to verify group attendance when its enrollment has no recorded attended state. No separate email reminder, no new env vars, no external notification service.
- Legacy unverified review data is preserved in its original relation; it is not counted or shown as verified. The unsafe unbound review creation API is replaced by session-bound actions; old PUT/DELETE routes return 410. No course review, session-count or course data changes.
- One-on-one verification means a completed booking owned by the student, not independent proof of physical attendance. Scope follows the existing frontend-origin configuration. Legacy booking/group tables are not environment-scoped; use isolated staging and production databases, as before.

## Staging installation
Back up the staging database. First ensure all of the migration 133 update is committed and deployed on release/staging. Do not apply this patch over incomplete migration 133 changes. No direct deployment was made.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
mkdir -p "$HOME/Downloads/tulinkup-tutor-reviews"
unzip -o "$HOME/Downloads/TuLinkUp-Full-Codebase-TutorReviews-20261218.zip" -d "$HOME/Downloads/tulinkup-tutor-reviews"
PATCH="$HOME/Downloads/tulinkup-tutor-reviews/tutor-reviews-update.patch"
git apply --check --index "$PATCH"
git apply --index "$PATCH"
git diff --cached --check
git diff --cached --stat
)
```
If the check fails, stop and inspect git status / git diff; do not reset or overwrite local changes.

Run migration 134 once in Supabase staging SQL Editor:

```bash
pbcopy < backend/migrations/134_verified_tutor_reviews.sql
```

Then run the read-only assertions separately:

```bash
pbcopy < backend/tests/courses/134_verified_tutor_reviews_assertions.sql
```

Expected result: Verified tutor reviews 134 assertions passed. The assertions check RLS, backend-only grants, notification compatibility and aggregate consistency. They do not send actual notifications. Stop on failure. Confirm existing notification-owner settings without changing them:

```sql
SELECT scope FROM public.session_notification_owner WHERE singleton;
```

If not staging's configured FRONTEND_URL origin, do not transfer ownership blindly; check the deployment's isolation/configuration first. Confirm SESSION_REMINDER_SCHEDULER_ENABLED and LIVEKIT_ATTENDANCE_ENABLED in the staging Render environment, and existing ADMIN_ALLOWED_ORIGINS on Vercel.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Add verified tutoring session reviews, ratings and moderation"
git push origin release/staging
)
```

Confirm Render deploys the new commit before running:
```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
)
```

## Acceptance
1. Student dashboard > History: open a completed one-on-one booking; submit 5 stars and comment. Reload and edit.
2. Student group classes > Completed: test a class with verified attendance and a class without attendance; only eligible class accepts reviews.
3. Public tutor profile and search: confirm average/count and anonymous verified review; log in as the tutor, open /profile > Reviews, respond.
4. Student/tutor flags a review. Admin with reviews.delete permission completes MFA, visits /dashboard/admin/tutor-reviews, hides review with reason and confirms rating excludes it; restore it and confirm rating again.
5. Confirm the in-app bell creates only one reminder per eligible unreviewed session when the existing worker is enabled. No reminder for already-reviewed sessions, cancelled sessions or absent students.
6. Check previous course marketplace reviews, tutor completed-session statistic and other staging flows remain intact. End-to-end authenticated staging testing and true LiveKit attendance verification are still required before production.

## Local verification
- Isolated PostgreSQL-compatible PGlite fixture executes migration 134 and staging read-only assertions. Covers eligibility, unauthorized actors, rating validation, idempotent edits, public anonymization, scope isolation, averages, replies, reporting, hide/restore/dismiss, reminder deduplication and restricted role access.
- Backend non-integration suite: 1,752 passed. External integration tests require private database/socket and provider setup; not run.
- Frontend suite: 516 passed, including three new review-proxy checks. Fixed two missing mocks in the pre-existing profile access test fixture; no unrelated application changes.
- Changed frontend files linted and production build executed. Real staging Supabase/Render/Vercel and browser acceptance are not independently verified.

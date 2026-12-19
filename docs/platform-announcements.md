# Platform announcements (migration 136)

The former static Courses promotion in the shared sidebar has been replaced by
an administrator-managed feed. No course, campus, or career announcements were
removed; course instructor notices and institutional board posts remain their
own features.

## Administration

Open Dashboard > Announcements as a Super Administrator with current MFA.
Create or edit a title, plain-text message, audience, publish date, optional
expiry date, optional HTTPS image URL (or existing /images asset), optional
action label and destination (same-origin path or HTTPS), pin and optional
notification. Save as a draft or publish with the selected dates. Unpublish
or soft-delete to remove from public display while retaining administrative
history. Version checks prevent stale edits, and creator/updater identities are
recorded. Dates are entered in the administrator's local time and stored in UTC.

The announcement feed is accessible from the sidebar and /announcements,
including mobile menu navigation. Active, non-expired, non-deleted records
are ordered pinned-first, newest publication date first. The sidebar shows
up to three notices and links to the paginated list. The feed refreshes every
minute while visible. There is no automatic initial announcement: create the
existing Courses promotional message in the administrator dashboard if desired.

## Audience and delivery

Everyone includes anonymous visitors. Student and tutor notices are restricted
to matching active, email-verified platform accounts. Institutions includes
authenticated active institutional portal staff and active email-verified
platform accounts whose email matches accepted, non-revoked staff in the
current origin. Institutional portal-only accounts see notices in their school
dashboard; they do not have a separate bell or email broadcast mechanism.

A scope-bound worker scans once per minute, locks up to five due notices using
SKIP LOCKED, and writes the existing in-app notification event and delivery
marker in one transaction. Notifications are generic with a link to the
announcements page (the currently authorized audience is checked on read).
Recipients are eligible active verified platform accounts at time of dispatch.
Notifications are sent once per announcement, not for edits, republication,
later signups or later role changes. Unpublishing/deletion does not recall a
previous bell notification; it removes the current notice. The optional image
is a URL, not a new upload system. External images are loaded directly by the
browser without referrer; use trusted public image URLs.

No email blasts or real-time websocket fanout were added. The existing bell
polling discovers the new event.

## Deploy in order (release/staging)

Requires the LearningHistory update and migrations through 135.
Extract platform-announcements-update.patch from the delivered full ZIP.
Run git apply --check --index followed by git apply --index. Inspect the staged
diff. Before deploying, back up the staging database using your normal backup
process and apply backend/migrations/136_platform_announcements.sql in the
staging Supabase SQL editor. Run
backend/tests/courses/136_platform_announcements_assertions.sql separately.
It checks grants/denial and rolls back isolated schedule/audience/worker
fixtures. It does not send real notifications. Do not proceed if it fails.
Commit staged changes and push release/staging; wait for Render to complete,
then deploy Vercel with the existing staging deploy script.

## Validation

- 534 frontend tests pass.
- 1758 non-integration backend tests pass.
- Full backend suite: 1805 passed, 98 failed and 6 skipped; failed tests need
  unavailable private PostgreSQL fixtures (Didit and pricing integration);
  no new announcement tests failed.
- Targeted ESLint and Next.js production build pass.
- Migration inspected and assertion script supplied; no local PostgreSQL
  executable or disposable fixture is available, so SQL was not executed.
- No staging or production deployment, MFA browser test or actual broadcast
  was performed.

Staging smoke test: create a draft as a super admin, verify it is hidden;
publish a student-only notice, check student/tutor/anonymous isolation,
schedule a future start and expiration, pin, edit, unpublish and soft-delete.
Confirm notification delivery only after active publication, and no duplicates
after worker retry or edit. Test a school session and a revoked session.
Use a harmless staging notice and test accounts for notifications.

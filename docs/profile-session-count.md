# Tutor profile completed-session count (migration 133)

The existing Sessions statistic now uses a real count for the tutor's own /profile and public /tutors/[slug] profile. It uses the existing private/public tutor API responses; no new routes, client requests, providers, dependencies or environment variables.

## Counting rules

- One completed one-on-one booking (bookings.status = completed) counts once, including bookings manually marked completed under the existing workflow.
- One completed group class (group_classes.status = completed) counts once, regardless of attendance or enrollment count.
- One completed course live-class meeting linked to a course and hosted by its tutor counts once, in the backend's configured frontend-origin scope. Completed history is retained if a course is unpublished or suspended.
- Ordinary meetings, upcoming/pending/live/cancelled records, course video lessons, campus volunteering and manually approved makeup requests without their own course live-class meeting are excluded.
- Legacy booking and group records are not environment-scoped; existing database isolation applies. This is a completion-state metric, not independently verified attendance. Existing records are counted automatically; no backfill. Zero means no matching completed records; a dash means the aggregate is unavailable. Reload the profile after completion.
- Public API returns only the aggregate number for an active approved tutor. The owner route keeps its existing tutor authorization. The SQL function is executable only by the backend role (and database owner / administrators), never browser Supabase roles. Existing student profiles, marketplace listings, and Phase 9–14 workflows are unchanged.

## Install on staging

Back up staging first. Requires migration 132 and its code already installed. Do not replace the working tree with the full archive; it contains a targeted patch.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
mkdir -p ~/Downloads/tulinkup-session-count
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-SessionCount-20261218.zip -d ~/Downloads/tulinkup-session-count
git apply --check ~/Downloads/tulinkup-session-count/session-count-update.patch
git apply --index ~/Downloads/tulinkup-session-count/session-count-update.patch
git diff --cached --check
git diff --cached --stat
)
```

If the patch check fails because a file has local modifications (especially TutorCommunityProfile.js), stop and reconcile those modifications without overwriting them. Do not reset or force apply.

Copy the migration to Supabase staging SQL Editor (run once):

```bash
cd ~/Developer/tulinkup-deployment
pbcopy < backend/migrations/133_tutor_completed_sessions.sql
```

Expected: success/no rows. Then copy the read-only staging assertions to a separate SQL Editor query:

```bash
pbcopy < backend/tests/courses/133_tutor_completed_sessions_assertions.sql
```

Expected: Session count 133 assertions passed. Stop if either fails.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Show completed tutoring and course session counts on tutor profiles"
git push origin release/staging
)
```

Confirm Render staging backend deploys that commit successfully, then deploy the frontend using the existing script:

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
)
```

## Verify

Reload /profile and the matching public tutor profile; both should show the same nonnegative count. If there are no completed sessions, expect 0. Complete one test tutoring booking, one group class, and one course live class separately and reload; each should increase the total by one. Complete an unlinked ordinary meeting and cancel another test session; the total should not change. Check another tutor to ensure independent totals. If "—" persists, confirm migration privileges and the Render log for "Tutor completed session count unavailable."

Local PostgreSQL-compatible fixture validates three source types, scopes, unrelated meetings, cancellations, tutor isolation, zero, updates and role grants. It is an isolated PGlite fixture, not a staging database connection. Staging has not been modified or deployed by this delivery. Real browser/account and LiveKit staging acceptance remain for the operator.

Regression notes: production frontend build and ESLint on changed components passed. The full frontend run passed 508/513; five existing profileAccess tests fail due to the preexisting CoursePortfolio mock omission. The unrestricted backend run passed 1,794 tests, skipped six and could not complete 98 external database integration tests (97 hardcoded private PostgreSQL socket checks and one required disposable pricing socket). Those require the original isolated test database environment. No real staging database was used.
The comparable non-integration backend suite passed all 1,747 tests.

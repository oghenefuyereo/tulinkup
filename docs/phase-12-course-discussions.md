# TuLinkUp Phase 12 — Course discussions

This release builds on the exact Phase 11 archive, preserving grading, completion, makeup sessions, notifications, video progress, captions and existing community functionality. No direct deployment was performed.

## Feature audit and implementation

The public community already supports public discussions/questions and accepted answers. It does not enforce course enrolment or lesson membership, so the course board is separate and reuses existing course authentication, scope, enrolment, instructor ownership, account eligibility and user-block rules rather than exposing course conversations publicly.

- Course-specific board: published course overview → Course discussions → Open discussions. All discussions, general discussions and individual lessons can be selected. The course owner and enrolled learners can start and reply to discussions.
- Lesson-specific questions: learning page → Lesson questions → Open lesson questions → Ask a lesson question. These threads also appear on the course board.
- Instructor responses: the course owner can reply from course overview or Preview lessons; the instructor badge is generated on the server.
- Student-to-student discussions: enrolled learners can post plain text threads and reply to each other, with no access for outsiders. The board respects both directions of user blocks and hides content/counts/accepted state for ineligible authors.
- Accepted answers: the thread author or course owner may accept/unaccept a reply. Only one accepted reply per thread; accepted replies appear first and resolved badges are displayed on the board. Instructor pins/unpins a thread; pinned discussions appear first.
- Moderation: thread authors may remove their own thread (including all replies from view); reply authors may remove their own reply; course owner can remove visible threads/replies. This is soft removal, not full administrative reporting/moderation (Phase 14).
- Private, paginated boards: 10 topics and 25 replies per page, retry-safe UUID creates, 150-character titles, 4,000-character bodies, maximum 20 topics and 100 replies per author/scope per rolling 24 hours, 10 pins per course/scope. Existing API request rate limits apply. Offset pagination may shift when other users post or change pins; use Refresh. No editing, attachments, search, nested replies, automatic notifications or realtime push in this phase; no changes to existing public community.
- Draft/unpublished courses do not expose discussions. Retained threads become available again when the same scope is republished; deleted lesson threads retain their former lesson title and appear on the general board. The course builder remains unchanged.
- SQL migration 130 adds two RLS-protected tables and one backend-only scoped RPC. Client cannot access tables directly. No new packages, secrets, external providers, or storage buckets.

## Verification

- Backend non-integration unit suite: 1,735 passed, 0 failed; three new service tests.
- Frontend suite: 505 passed, 5 failed; same five existing profileAccess.test.cjs failures involving the CoursePortfolio mock. New discussion proxy test passed.
- Next.js production build and changed frontend ESLint: passed.
- Isolated PGlite fixture (simplified dependencies, not full staging schema): migrations 100/101/127/128/129/130 applied with 116 checks passing, including preceding grading, notification and video regressions; new checks cover enrolment/scope/lesson boundaries, retry safety, peer/instructor replies, pins, accepted-answer uniqueness, cross-thread denial, block visibility, soft removal, private grants and pagination.
- Staging rollback-only assertion script included, requires an approved tutor and the actual migrated database; not executed on staging. Browser interaction, mobile layout and live staging verification remain pending.
- Existing Phase 10 Render deadline-worker warning remains unverified operationally; SQL diagnostics previously passed, but actual worker still needs confirmation.

## Installation (existing release/staging branch)

Back up staging, ensure migration 129 is already applied. Download the full archive to Downloads, then run the following in your existing repository. It applies only Phase 12 changes and protects other local edits. Stop if the patch check fails; do not reset or force-overwrite. No new environment variables.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
mkdir -p ~/Downloads/tulinkup-phase12
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-Phase12-20261218.zip -d ~/Downloads/tulinkup-phase12
git apply --check ~/Downloads/tulinkup-phase12/phase12-update.patch
git apply --index ~/Downloads/tulinkup-phase12/phase12-update.patch
git diff --cached --check
git diff --cached --stat
)
```

In the staging Supabase SQL editor, run migration 130 once (copy to clipboard on macOS):
```bash
pbcopy < backend/migrations/130_course_discussions.sql
```
Expect success/no rows. Then run the rollback-only assertions in a new SQL query:
```bash
pbcopy < backend/tests/courses/130_course_discussions_assertions.sql
```
Expect **Phase 130 assertions passed**. Stop on any SQL error. Do not rerun earlier migrations.

After the checks pass, commit only the staged Phase 12 patch, push and confirm Render's staging backend deploys the new commit successfully before Vercel. If Render does not auto-deploy, use Manual Deploy → Deploy latest commit in the staging service. No production deployment.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Add private course discussions and lesson questions"
git push origin release/staging
)
```

Once Render is live, use the existing staging frontend script, preserving staging settings:
```bash
cd ~/Developer/tulinkup-deployment
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
```

## Staging acceptance checklist

1. Tutor: publish an existing test course (not a production course); open its overview and Open discussions.
2. Enrolled learner A: open a lesson and ask a question; verify it appears in the overview with the lesson title.
3. Enrolled learner B: respond; tutor: reply and pin the question. Verify instructor badge and pinned-first order.
4. Learner A: accept B's reply, then instructor replaces it with another reply; only one accepted marker.
5. Verify outsider cannot access discussions, learner cannot pin, and a learner can remove only their own entries.
6. Check phone viewport and previous/next controls; refresh and reload persistence.
7. Verify existing gradebook, notices and video learning still work.

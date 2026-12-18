# TuLinkUp Phase 14 — Instructor analytics and moderation

Built against the exact Phase 13 full archive. No direct deployment. Existing course grading, progress, certificates, notifications, live sessions, makeup sessions, video tracking, discussions, marketplace, storage and provider integrations remain intact.

## Audit and implementation

The existing instructor overview has a learner progress roster and gradebook; course cards include enrollment counts. The previous application supported direct instructor publication/unpublication but not an administrator-enforced course review queue or course-specific reports. Existing administrator account tiers, protected dashboard, MFA session verification, transaction helper and meeting cancellation rules are reused.

### Instructor analytics

Course builder and published course overview → Course analytics → View analytics. Aggregates existing records without a new tracking service or duplicate gradebook:

- Enrollment: currently eligible enrolled learners, new enrollment within rolling 30 days.
- Completion: learners whose existing progress is 100% AND who have an awarded certificate, completion rate (completed / eligible), average lesson progress.
- Performance: normalized average percentage across graded assessment results, counts graded/passed/not passed/ungraded, pass rate, per-assessment average/pass/graded counts. Best quiz score and latest assignment/project attempt follow the existing Phase 9 grade-items function. Ungraded includes not started. First 50 assessments sorted by title are displayed; summary includes all; individual grades remain in gradebook.
- Engagement: unique eligible learners with a lesson open, video checkpoint or lesson completion in last 30 days; number of eligible learners with nonempty ready-video coverage, cumulative approximate unique watched minutes, learner discussion/reply counts. These are not verified viewing time, exact session duration or attendance metrics. Historical inactive or blocked accounts are excluded from aggregate; no new detailed activity logging, exports or analytics warehouse. Large-scale query performance remains to be measured in staging.
- Instructor only; no individual data exposed to nonowners. Empty denominators shown as unavailable.

### Publication, reporting and moderation

- **New publication rule:** existing published courses remain available (grandfathered). New drafts and every republication require approval of the current saved draft. Tutor submits in Course builder → Publication approval; Super Administrator approves/rejects in Dashboard → Course moderation; tutor refreshes approval then may use Publish for free. No direct admin publishing or automatic republishing.
- Approval is tied to course revision/content revision and a SHA-256 fingerprint of the completion policy, current scope's marketplace settings, ready media and captions. Changes invalidate pending/approved review; submit again. Existing authoring revision rules cover saved course details, lessons, links, activities and live scheduling. Existing publication completeness and live scheduling validations still apply; an approval does not skip them. Uploads must be ready before submission.
- Review queue: pending, published, reported, suspended, all reviewed. Super Administrator uses the current existing authenticated/MFA-backed session; per-request verification occurs inside the existing administrator transaction. Ordinary delegated administrators cannot moderate courses in this version; no change to existing permission registry. Admin may inspect saved course metadata, lesson notes, assessment definitions, links, session schedule, and signed ready video/PDF access in scoped lesson review. No student submissions or unrelated private data is included.
- Verified users who can see a published course (except its owner) can report it with reason/detail (2,000 characters). One open report per reporter/course/scope, daily limit 10, retry-safe. Reporter identity is not returned to the instructor or admin queue UI. Super Administrator investigates and resolves/dismisses with a reason. Course-level reporting and moderation, not individual review/discussion reports; existing instructor discussion removal and learner review removal remain unchanged.
- Admin unpublish returns a course to draft and requires approval before future publication. Suspend also returns to draft and prevents tutor submission or publication until an administrator restores it. Restore only lifts suspension; it leaves course unpublished and needs a new approval. Admin actions preserve enrolments, grades, progress, reviews, course materials and certificates. Existing learner content/catalog/preview access is removed by the existing published-status rule. Already issued signed URLs remain valid until expiry. Unpublishing live courses reuses existing course_sync_sessions, readiness checks, cancellation notifications and refuses if a room is live/ending; end the active room before retry. Scheduled makeup requests are retained; no new cancellation workflow or email is introduced for moderation. Prior course completion certificates remain verifiable according to existing rules.
- Submission, approval/rejection, suspension/unpublication, restoration and report decisions are recorded in a private course-specific immutable-through-API decision history; all admin decisions require a note and stale state/fingerprint checks. Moderator reasons on the course are visible to owner; reporter details are not. No separate notification events/email; instructors refresh status.
- Migration 132 adds three private RLS-protected tables, narrowly granted RPCs, and replaces course_publication in-place using its existing logic plus approval gate. Existing published courses are not modified by migration. Review scope stays bound to the environment of first submission/moderation; no cross-environment publication shortcut. No new dependencies, secrets, buckets or integrations.

## Verification

- Backend non-integration suite: 1,744 passed, zero failed (five new validation/MFA-bound admin service/live protection tests).
- Frontend suite: 507 passed, five failed; same pre-existing profileAccess.test.cjs CoursePortfolio mock failures. New course proxy test passed.
- Changed frontend ESLint and Next.js production build passed, including protected dashboard route.
- Isolated PGlite fixture: 197 assertions passed across prior phases and Phase 14. Checks include grandfathering, actual publication function gate, analytics, role and scope isolation, reports, stale review and media/marketplace-related invalidation, approval, unpublish, suspension, restoration, preserved enrollment/completion, audit history, grants and real existing live-sync active-room refusal/rollback. Fixture uses simplified auth/schema and external provider dependencies; no actual staging SQL execution.
- Rollback-only staging assertions in backend/tests/courses/132_course_analytics_moderation_assertions.sql require an active verified Super Administrator and approved tutor. They test database workflow without external provider calls. Actual MFA, UI, signed media inspection, meeting cancellations and mobile/manual end-to-end staging verification remain pending. Earlier 127–131 rollback fixtures assume the previous direct-publish workflow; use the new 132 assertions after migration (the local cumulative smoke executes old checks before installing 132). Do not rerun earlier migrations.
- The previously observed Phase 10 Render deadline notification worker warning is still an operational issue not independently verified. Continue full regression/worker tests before production.

## Staging installation

Back up staging first. Migration 131 must already be applied. Apply Phase 14 patch only to existing release/staging branch; stop if checks fail, protect unrelated local changes, do not reset or force-overwrite.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
mkdir -p ~/Downloads/tulinkup-phase14
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-Phase14-20261218.zip -d ~/Downloads/tulinkup-phase14
git apply --check ~/Downloads/tulinkup-phase14/phase14-update.patch
git apply --index ~/Downloads/tulinkup-phase14/phase14-update.patch
git diff --cached --check
git diff --cached --stat
)
```

Run migration 132 once in Supabase staging SQL Editor:

```bash
cd ~/Developer/tulinkup-deployment
pbcopy < backend/migrations/132_course_analytics_moderation.sql
```

Expect success/no rows. Then run the rollback-only assertions in a new query:

```bash
pbcopy < backend/tests/courses/132_course_analytics_moderation_assertions.sql
```

Expect **Phase 132 assertions passed**. Stop if the query fails. The existing staging administrator trusted origin must be configured as previously used for administrator actions; no new environment variables.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Add course analytics administrator approvals and moderation"
git push origin release/staging
)
```

Confirm the Render staging backend deploys the new commit, then run the existing Vercel deployment script:

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
)
```

## Staging acceptance checklist

1. Confirm existing published courses still available and prior grading, video, discussions and marketplace work.
2. Create test draft. Submit for approval; confirm it cannot publish without approval. Edit after submission and confirm stale review blocked.
3. Sign into existing Super Administrator account, complete MFA, visit /dashboard/admin/course-moderation, inspect lesson, video and PDF. Approve or reject with reason. Tutor refreshes, then publishes approved draft.
4. Enrol test students, submit/grade assessments, complete lessons, watch a video and post discussions; reconcile analytics with gradebook and progress.
5. Submit report as another verified user; admin resolves/dismisses and verifies history. Test unpublish, suspend, restore, and approval-before-republish. Verify enrollment and records retained.
6. Test live-course unpublication on scheduled and active class: cancellation notices for scheduled classes, active class refusal without partial mutation. Verify worker operational status and real mobile browser.
7. Do not promote to production until all staging checks and outstanding regression issues are accepted.

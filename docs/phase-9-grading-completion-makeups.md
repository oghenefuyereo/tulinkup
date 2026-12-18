# TuLinkUp Phase 9 — grading, completion rules and make-up sessions

**Status:** Implemented in source; production deployment and full staging verification remain pending.

## Source audit

The input archive was TuLinkUp-Full-Codebase-20261218-124618(1).zip. Existing course migrations 096–103 already cover draft CRUD, publication, recorded media, enrolment, quizzes, manual submissions and feedback, lesson progress, certificates, live meeting attendance and community portfolios. The baseline already supports private PDFs and marks, automatic quiz scoring, revision requests, certificate verification privacy and live room access controls. Those mechanisms remain in place. Course completion previously required any final manual grade (including zero), a passing attempt per quiz and attendance in a completed live room. There was no consolidated gradebook, optional passing threshold for manual work or make-up recovery.

## What changed

- **Gradebook**: owner view with learner pagination, private learner view, current active assessment versions only, best quiz score, latest manual attempt, pass requirement and status. A points-weighted total of graded work is shown; pending assessments are excluded and this is not a separate final course grade. Existing submission feedback and downloads remain in the original review UI.
- **Completion policy**: instructor can set a single 0–100% minimum for each manual assignment/project/final project before the first enrolment, from the draft builder or published gradebook. Zero preserves the existing requirement of a final grade. Per-quiz pass requirements remain separate. The policy locks once any enrolment exists, so old grades and certificates are not retroactively changed. Passing manual marks are final; a failing manual grade under the new policy permits another attempt. The submission history is retained.
- **Make-up sessions**: learners who missed a completed original live class can request a make-up; instructors can schedule/reschedule with local time, 15–120 minute duration and joining instructions, decline with reason, and confirm attendance after the scheduled end. The learner sees their own status and instructions. Existing meeting schedule conflicts and other scheduled make-ups are checked when saving. A completed request satisfies the original lesson attendance requirement without inserting a false attendance event. Versioned decisions reject stale updates.
- **Implementation decision**: a make-up is an instructor-arranged alternative session, not an automatically provisioned LiveKit room. The instructor can arrange it in existing Meetings or elsewhere and enter instructions, then manually attest attendance. The app does not reserve a Meetings slot automatically, send notification emails for make-ups, automatically verify provider attendance or guarantee that future independent meetings cannot overlap. A declined request is terminal for that missed class. These limitations are explicit; automated room/notification integration and reopening declined requests are follow-up work.
- **Access boundaries**: existing course feature flags, authenticated route, rate limiter, strict proxy allowlist, server-derived user/scope, publication/enrolment checks, owner-only actions and blocked/suspended learner filtering. New table has RLS and no direct API role access. Only privileged backend role may call exposed RPCs; helper remains private. No new secrets or dependencies are required at runtime.

## Migration and deployment

New file: `backend/migrations/127_course_grading_makeups.sql`. Apply after migration 126, through the same privileged migration process used for earlier course functions. Do not edit/re-run earlier migrations. Take a database backup and apply this migration on staging first. The migration is transactional and defaults manual pass percent to zero, so current courses retain their behavior. Existing grade, quiz, certificate and attendance rows are preserved. New functions and modified existing functions must have their grants preserved exactly; run the supplied assertions to check permissions.

Deploy backend and frontend only after the staging migration succeeds. Existing `COURSES_ENABLED` and `NEXT_PUBLIC_COURSES_ENABLED` flags and environment/provider configuration are unchanged. No external providers were contacted during the implementation/testing.

## Verification

- Backend non-integration suite: 1,725 passing (includes four new service tests).
- Frontend suite, run from frontend directory: 500 passing, five failing; untouched input: 497 passing, same five failing. Existing `profileAccess.test.cjs` mocking rejects the already-existing `./courses/CoursePortfolio` dependency; no new regression detected. Initial root-directory run also encountered two cwd-sensitive tests that pass from the frontend directory.
- All course-specific JavaScript test files: passing (151 backend and 33 frontend).
- Changed frontend course modules: ESLint passed.
- Next.js optimized production build: passed.
- Migration 127 applied to an isolated PGlite (PostgreSQL-compatible) fixture with baseline 100 and 101 definitions and representative course/meeting dependencies. Fifteen behavioral checks passed: draft/owner policy, lock after enrolment, privacy, grade status, failed-grade retry, completion gates, stale decision/early completion denial, certificate issuance and agenda status. This fixture uses simplified auth and meeting functions; it is not a full Supabase deployment. No real staging/production credentials were available; full migration chain, existing staging assertion scripts, provider integrations and true end-to-end browser workflows remain unverified.
- Added rollback-only staging assertion file `backend/tests/courses/127_course_grading_makeups_assertions.sql` (requires an approved staging tutor and the actual course/meeting schema). Not run against a live database here. Run along with 096–103 SQL assertions after staging migration.
- Local reproducibility: install the application dependencies via npm ci in each package. Run backend tests from backend and frontend tests from frontend:

```sh
cd backend
node --test $(find tests -name '*.test.js' ! -name '*.integration.test.js' | sort)
cd ../frontend
node --test tests/*.test.*
npm run build
```

For the isolated database smoke fixture, copy `backend/tests/courses/phase9-local-smoke.mjs` into a fresh temporary directory, install `@electric-sql/pglite` there (not in the application), and invoke `node phase9-local-smoke.mjs /absolute/path/to/codebase`. The fixture is intentionally simplified, and the staging assertions are the authoritative next verification.

## Before launch

1. Review and apply migration 127 to staging; run the existing migration assertions and new 127 assertions with a real approved tutor fixture.
2. Do authenticated end-to-end testing with a learner and instructor (draft threshold, enrolment lock, fail/retry/pass, live miss, scheduling, rescheduling, denial, completion, certificate and blocked users).
3. Check course data access via all deployed origins and the real Supabase role grants; verify actual Meetings and LiveKit behavior, timezone display, mobile accessibility, and scheduled-session overlaps.
4. Resolve the five pre-existing profile test failures, then run the full suite including database integration tests.
5. Proceed to Phase 10 (notifications and announcements); add course make-up notifications and automatic room provisioning if desired.

No production database, real user records, deployments or provider settings were modified. This phase is not a declaration that TuLinkUp is ready for production.

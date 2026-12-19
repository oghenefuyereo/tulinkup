# Phase 141 — Account preferences and professional career access

## Implemented
- Store the selected Learner/Educator/Professional workspace in a per-account
  SQL preference table. Save from the authenticated personal session; the role
  and ID are not accepted from the client. The server validates the session
  version and active personal account; the UI confirms persistence before
  switching. Auth/me supplies the saved preference on login and navigation.
- Old per-browser preferences fall back only until an account saves a server
  preference. A directly bookmarked workspace is viewable without overwriting
  the account preference; explicit selection saves it. The last saved selection
  is loaded on another device when it signs in or refreshes session data.
- Open existing career recruitment to verified students and tutors without
  changing either role or candidate identity. Reuse the existing application,
  profile, saved jobs, alert, interview, messaging and report services.
- Maintain candidate ownership, email verification, active-account checks,
  employer approval/moderation, campus membership restrictions, consent,
  privacy and organization/admin authorization. The internal 'student' recruitment
  channel name remains for compatibility, meaning candidate rather than a role.
- Migration 141 adds the preference table and a constrained server-only
  setter function. It updates only the three audited eligibility predicates in
  the current hiring_api and hiring_thread definitions, aborting if their
  expected definitions differ. No role, user record, verification or tutoring
  entitlement is modified.

## Scope not completed
Learner-to-educator activation using the existing verified application process
and tutor access to student-only tutoring/group-class/campus services still
require the broader role/capability and profile-ownership redesign. They are
not activated by this migration. No self-promotion is allowed. Career access is
not a campus affiliation grant and does not enable peer hiring or campus services.

## Staging deployment order
1. Apply the patch against the AccountModes release/staging baseline.
2. In staging Supabase SQL editor run
   backend/migrations/141_personal_workspace_preferences_careers.sql
   (after migration 140). Run the rollback-only assertions at
   backend/tests/institutions/141_personal_workspace_preferences_careers_assertions.sql.
   If either fails, stop and inspect the error before deploying application code.
3. Commit/push the patch, deploy Render backend, wait for a healthy service,
   then deploy Vercel staging. Both application layers must be upgraded.
4. Sign in as each personal role, save a different workspace, reload, sign in
   again on another browser and verify the saved mode. Check account separation.
   As tutor, open Professional > Careers, save a career profile, browse and test
   submitting to a fixture employer job, then verify employer can manage the
   application and exchange interview messages. A school-only job without
   appropriate campus affiliation and another candidate's application must
   remain inaccessible. Try unverified sessions and organization/admin accounts.

## Verification
Frontend: 566 tests passed; production build passed; targeted ESLint zero errors.
Backend: 1,772 non-integration tests passed. SQL migration reviewed against
migrations 123 and 126, but not applied or executed here: a PostgreSQL server and
the disposable DB fixtures are unavailable. The rollback-only SQL assertions
must pass on staging before deployment. No live staging deployment performed.

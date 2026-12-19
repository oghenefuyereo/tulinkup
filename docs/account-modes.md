# Personal account workspaces: Learner, Educator, Professional

## Implemented scope

This release introduces three personal workspace modes in the account menu and at
`/dashboard/workspace/learner`, `/dashboard/workspace/educator` and
`/dashboard/workspace/professional`. The mode is a presentation preference, not
an authentication or authorization role. A user stays signed in with their
existing personal account ID, session, profile, community identity, followers,
messages and saved content. All role- and verification-based gates are retained.

The current mode is shown in the account menu. Clicking a mode opens its workspace
and remembers the last selection in storage scoped to the authenticated person's
ID on the current browser. Existing students default to Learner and existing tutors
default to Educator. Invalid or unavailable storage falls back safely. Preferences
do not sync across browsers or devices. Guests and admins have no personal mode;
the employer and institution portals remain independent.

Registration still uses the two legacy identity pathways: Learner / Professional
(existing student role) and Educator (existing tutor role). This avoids changing
the underlying email, Google or GitHub authentication semantics. Professional is not
a third database role and can be selected after sign-in.

## Workspace capability audit

- Learner: existing course catalogue and learning progress work for both personal
  roles when courses are enabled and email eligibility is satisfied. Existing
  student tutoring sessions, group-class enrolments and learning history are
  linked only for the student role. Tutor learner mode exposes available course
  learning and public browsing, not student-only mutations.
- Educator: the existing tutor dashboard, verification, availability, course
  builder and group-class management are reused. An existing learner may select
  the workspace but cannot access protected teaching tools or self-promote to
  tutor. The workspace explicitly explains that dual-role activation is not yet
  supported.
- Professional: existing meeting dashboard/settings for both eligible roles;
  existing career applications/profile for students; shared profile, messages
  and community. Meetings still require the feature flag and verified email.
- Existing employer, institution and administrator sessions, routes and roles are
  not changed.

## Outstanding authorization work

The users table, JWT validation, profile services, booking/group-class logic,
campus policies, recruitment services and their SQL functions treat student and
tutor as authorization roles. This release deliberately does not change a user's
role in the database or mint different role claims when they select a workspace.
A full dual-role capability migration remains necessary to let existing students
activate tutor capabilities via verified application on the same ID, let existing
tutors book and enrol in student-only offerings and access student career tools,
and keep those distinct private records secure. Do not implement this via
client-controlled role changes, separate accounts, or relaxed authorization.
Documented requirements for that follow-up include independent verified educator
capability, migration/backfill, ownership and self-booking checks, profile
compatibility, authorization audits, and SQL/API regression coverage.

## Deployment

Frontend only; no Supabase migration or new environment variables, no Render
backend deployment required. Apply the standalone patch to release/staging after
the EmployerPortalLogo update. Commit and push, then run the existing Vercel
staging deployment script.

## Verification

- Frontend full regression suite: 562 passed, zero failures.
- Backend non-integration tests: 1,769 passed, zero failures.
- Attempted backend integration-inclusive run: 1,340 passed, 6 skipped,
  98 failed. Missing/inaccessible disposable PostgreSQL fixture sockets and
  fixture configuration blocked integration tests. No backend code or migrations
  were changed in this release.
- Frontend optimized production build with courses, meetings and community feature
  flags enabled: passed.
- Targeted ESLint: zero errors; one existing Header.js location.assign warning.
- Added route authorization, preference isolation, role-gated workspace presentation
  and regression tests. No authenticated live staging deployment or browser smoke
  test was performed.

## Manual staging smoke test

1. Sign in as an existing learner. Open the avatar menu; check the exact three
   mode names. Switch to Professional and launch Meetings; remain signed in.
2. Switch to Educator; learner-only account must not gain protected teaching
   access. Verify direct tutor routes are still denied.
3. Switch back to Learner, reload and revisit the feed; dashboard menu remembers
   the preference. Sign in as another account and confirm its default/preference
   is independent.
4. Sign in as an existing tutor. Switch to Learner and use My learning; switch to
   Educator and open existing tutor dashboard/verification. Switch to Professional
   and verify meetings. Confirm no profile, reviews or permissions changed.
5. Check organization portal and admin header and login behavior is unchanged.
6. Verify mobile and desktop menus, browser back/forward, direct workspace URLs,
   sign-out, and restrictions for unverified/expired sessions.

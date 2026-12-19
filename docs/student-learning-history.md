# Private student learning history

The student-owned profile's Learning history tab now loads the student's own
one-on-one sessions, group class enrolments and accessible course enrolments.
There is no new database table or migration. Records are read on demand.

- Tutoring: subject, tutor, booking date/time, duration and booking status;
  completed counts use the existing completed booking status.
- Group classes: title, tutor, scheduled time, duration and enrolment/class
  state; only completed classes with an attended enrolment count as attended.
  An ended class with a confirmed enrolment is not assumed to be attended.
  The current enrolment API does not expose all room attendance evidence;
  existing verified-review eligibility is unchanged.
- Courses: self-paced and hybrid enrolments; current lesson progress and
  certificate-awarded flag from the learning catalogue. A 100% lesson count
  alone is not completion or certificate eligibility.
- Bootcamps: live-format course enrolments (existing Live / bootcamp format).
  No separate bootcamp product or redundant records are created.
- Course history uses the existing scope, publication, account and moderation
  constraints. Unpublished, suspended or otherwise inaccessible enrolments
  are not listed; previously earned awards remain accessible through My
  certificates according to the existing certificate rules.
- Independent failure/loading states, session list expansion, course pagination
  (12 records per request) and links to existing dashboards and learning pages.

The new Next.js GET endpoint uses the authenticated student's cookie, verifies
the student role server-side, accepts only fixed history kinds, calls existing
authenticated backend endpoints, rejects mismatched booking owners, and
returns minimal read-only records with private/no-store response headers.
The course catalogue continues to use the existing authenticated course proxy.
Public student profiles do not mount the history component.

## Install (release/staging)

Requires the prior ReviewSave delivery (migration 135 already installed).
Extract learning-history-update.patch from the ZIP. In a clean staging
index, git apply --check --index then git apply --index, inspect staged changes,
commit, push release/staging and use the existing Vercel staging deploy script.
No additional Supabase migration or manual Render redeployment is required.

## Checks

531 frontend tests pass, including nine new history projection and proxy
tests. ESLint on changed frontend files and a Next.js production build with
NEXT_PUBLIC_COURSES_ENABLED=true pass. The SQL and Express source are unchanged.
No direct staging deployment or signed-in browser testing was performed.

Staging smoke test: sign in as a student, open My profile > Learning history.
Check all four sections with real records, pending/cancelled and attended
states, course progress and certificate link; exercise retry and load more.
Verify another student cannot request the first student's history and a tutor
or signed-out caller gets 403/401 from the new history endpoint. Ensure course
feature flag disabled state works and verify narrow viewport layout.

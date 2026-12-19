# Phase 142 — same-account educator activation (course authoring)

## Behavior
A verified active learner can open the Educator workspace, save and submit the existing live tutor questionnaire and complete an educator professional profile. The administrator sees the applicant in the existing tutor approvals queue, labeled course authoring only, and can inspect the submitted application and profile. An approval enables course authoring via the existing course builder and course system. Rejection, suspension, lost email verification, or a non-eligible application status removes access. The learner role, profile, bookings, community, career and meeting identity are not changed.

Tutor approvals, immutable application content, audit log, in-app notification and existing email outbox are reused. Course educator email and notification point to the educator workspace. Course authoring still requires the existing course moderation/publication process. Reviewed learner educator profiles are locked while approved; support must coordinate changes. Existing tutor behavior remains unchanged.

## Deployment order
1. Apply the Phase 142 patch on a clean release/staging branch that already contains Phase 141.
2. Run `backend/migrations/142_personal_educator_activation.sql` in staging Supabase SQL editor BEFORE deploying backend (new auth queries depend on the SQL functions).
3. Run `backend/tests/courses/142_personal_educator_activation_assertions.sql` separately. It should return Phase 142 assertions passed and rolls back its fixture data.
4. Ensure existing Render flag `TUTOR_APPLICATION_LIVE_ENABLED=true` on staging; retain all other existing variables. Deploy backend, then frontend.
5. Test as a verified learner and an administrator with existing tutor review/approval permissions. Submit a questionnaire and educator profile, verify pending status and hidden authoring links, approve, refresh status in the educator workspace, create a draft course. Confirm original learner role and learner bookings remain available. Reject/revoke and verify new authoring calls fail. Verify regular tutor and administrator flows. Test mobile.

## Checks and limitations
- Local Node regression suites: 1,774 backend non-integration tests and 566 frontend tests passed before final packaging. Production Next.js build completed with courses and meetings enabled. Added authoring guard and approval email coverage; updated workspace rendering coverage.
- SQL migration uses fixed search paths and explicit function execution grants. Staging SQL assertions are supplied but not executed against Supabase from this environment. No real provider or signed-in end-to-end testing.
- This is course-authoring activation, not unrestricted tutoring activation. A learner is still not a private tutor, public tutor listing, or group-class/bootcamp host. Existing identity/background verification routes remain tutor-only, and no new verification badge is issued. Live course hosting must be separately tested in staging. Existing application information-request/resubmission flows are not expanded to learners; contact support if an application needs revision.
- Existing institution/employer logins and administrator role boundaries remain unchanged.
- Do not enable unrelated verification or payment flags solely for this update.

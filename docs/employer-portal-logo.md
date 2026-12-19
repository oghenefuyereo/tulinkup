# Employer portal logo navigation

The employer dashboard uses a dedicated employer session. Previously the shared logo linked to the learning feed at `/`, which could redirect an authenticated employer to the student/tutor login.

The employer-only header now links to `#overview` with the accessible name "TuLinkUp employer overview". The shared logo uses a native anchor for fragment-only destinations, so the dashboard's existing hashchange listener updates the selected section without leaving the current portal. Normal Next.js logo links and the institution portal's static brand remain unchanged.

## Deployment

Frontend only; no Supabase migration, new environment variables or backend change is required. Apply the patch to the current release/staging branch after the EmployerSupport update, check the diff, commit, push and use the existing staging frontend deployment script.

## Verification

- Frontend regression suite: 554 passed, 0 failed.
- Staging smoke test (not performed on the live site): sign in as employer; open Company profile or Messages; click the TuLinkUp logo; verify the URL ends in `/dashboard/employer#overview`, the overview is shown and the employer stays signed in. Check the default employer landing-section preference is overridden by the explicit overview link. Verify normal sign-out and student/institution branding are unchanged.

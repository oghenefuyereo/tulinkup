# Centralized content sharing and community reposting (137)

## Scope and product decisions

This release builds on the AnnouncementSave codebase (migrations 127–136 and all previous course, session count, reviews, learning history, platform announcement and announcement validation work remain intact). It does not deploy automatically.

| Content | External | Repost | Integration |
|---|---|---|---|
| Community text/questions/resources (including article links) | Yes | Yes | Community post card and exact shared-post page |
| Community educational videos | Yes | Yes | Existing video post and protected player |
| Public approved tutor profiles | Yes | Yes | Public profile |
| Published upcoming group classes | Yes | Yes | Class detail; expired or live/closed classes not newly shareable |
| Published courses and live/hybrid bootcamps | Yes | Yes | Course overview |
| Configured free lesson previews | Yes | No | Course overview opens preview |
| Public job listings and internships/co-ops | Yes | Yes | Replaces existing ShareJob component |
| Public approved employer profiles | Yes | No | Replaces existing ShareJob company variant |
| Community-published portfolio projects | Owner only | Owner only | Existing portfolio community post; no new public portfolio page |
| Shared course certificates | Owner only | Owner only | My certificates, existing verification destination |
| Campus events, campus resources | Deferred | Deferred | Current campus content is membership-restricted; no authorized public target exists |
| Volunteer opportunities | Deferred | Deferred | Current campus volunteer workflows are private and recruitment has no public volunteer listing type |
| Public institution profiles | Deferred | No | Existing institutional portal and campus directory do not provide a public institution profile |

A community post must be community-visible, active/not deleted, from an eligible discoverable non-private account, and visible to the current viewer. Video must be ready. A portfolio post follows these same rules and only its owner may initiate a share or repost. A certificate must explicitly enable verification. Owner-only pertains to application sharing actions; it cannot prevent someone independently copying a link that is legitimately public. Existing private portfolio, submission, grade, feedback, attendance, and course materials are not exposed. Excludes tutor reviews, platform announcements, standalone availability, meetings, restricted campus and course records.

Existing community posts and published courses still require authorized sign-in to view. External links to those pages are not anonymous content publication. Public tutor, job, employer and group URLs retain their existing guest access. Free preview links follow existing verified-course reader rules. Existing student privacy applies to the reposter (private accounts remain follower-only even for a community repost).

## What changed

- One shared menu provides Copy link, native sharing (where available), WhatsApp, Facebook, LinkedIn, X, Telegram, email and sending a link to one existing eligible TuLinkUp conversation. Existing messaging service checks conversation authorization, blocks and send rules; sending does not create conversations or contact people automatically.
- Repost and repost with thoughts store a typed original reference; original content/author are resolved dynamically. Unique per scope/actor/target prevents duplicates. Undo removes the person's repost, not original content. A moderator-hidden record cannot be reposted to bypass moderation.
- Learning Feed For you shows three recent visible reposts, with independent full paginated Reposts view. Community navigation has a Reposts tab. Original attribution and live preview text are shown; original video and other content open on their existing authorized destinations. Reposts are not mixed into the ordinary post chronology.
- Original removal, unpublished/suspended course, disabled preview, private account, blocked user, expired job/class, hidden employer, certificate revocation, and non-ready video prevent the reference being resolved for viewers; existing repost records may reappear if the original legitimately becomes available again. The UI refreshes on focus, refresh and local mutation; previously displayed previews are not a live cross-device revocation mechanism.
- Reports are confidential and deduplicated. Super administrators can review reports, hide, restore or dismiss with audit note at Dashboard → Repost moderation. Existing authenticated super-admin and MFA governor checks apply. Admin overview shows non-hidden stored repost totals by type and signed-in share actions by channel in the past 30 days. Share intents do not prove content was received externally, anonymous intents are not recorded, and counts may be rate limited. No independent engagement ranking algorithm is introduced.
- Migration 137 keeps tables private (RLS, no direct grants), and exposes only scope-bound backend RPCs. Existing post rate limits are reused for eligible members. Original scope and eligibility guard imports remain unchanged.
- No new dependencies or environment variables. Existing STUDENT_COMMUNITY_ENABLED / COMMUNITY_POSTS_ENABLED, educational/video flags, COURSES_ENABLED, NEXT_PUBLIC equivalents and ADMIN_ALLOWED_ORIGINS apply.

## Validation

- Frontend Node tests: 541 passed.
- Backend non-integration Node tests: 1,764 passed.
- ESLint on changed application files passed.
- Next.js production build with community/course feature flags enabled passed.
- SQL migration reviewed against database definitions but **not executed locally**: no PostgreSQL/Supabase test database is available here. The rollback-only SQL assertions exercise private grants, visibility, blocked/private posts, duplicate repost, undo, report, moderation, scope, job expiry, course status and certificate revocation. Run them in the Supabase SQL editor; do not use SET ROLE tulinkup_backend. Existing tutor-dependent fixture checks require an approved tutor; test otherwise emits a skip notice. Integration tests that need a real database/provider fixture were not run. Perform signed-in student/tutor/admin staging smoke tests after migration. No production deployment performed.

## Installation on the existing staging branch

1. Download the full ZIP to Downloads. From the Mac terminal:

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
unzip -p "$HOME/Downloads/TuLinkUp-Full-Codebase-Sharing-20261219.zip" content-sharing-update.patch > /tmp/content-sharing-update.patch
git apply --check --index /tmp/content-sharing-update.patch
git apply --index /tmp/content-sharing-update.patch
git diff --cached --check
git diff --cached --stat
)
```

2. Run migration in the **staging Supabase project SQL editor**, using the SQL editor's usual database role (not SET ROLE). Apply the file once:

```bash
cd ~/Developer/tulinkup-deployment
pbcopy < backend/migrations/137_content_sharing.sql
```

Paste and run. Then copy the verification assertions:

```bash
pbcopy < backend/tests/courses/137_content_sharing_assertions.sql
```

Paste and run; expect `Content sharing 137 assertions passed`. If either produces an error, stop before committing/deploying and inspect the exact SQL error. The assertion fixtures roll back. Existing migration 137 must not previously exist under a different name.

3. Commit and push only the staged patch changes:

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Add centralized content sharing and community reposts"
git push origin release/staging
)
```

4. Allow Render's staging service to deploy that commit (or manually deploy latest commit in the dashboard if auto-deploy is disabled). Check startup and verify the backend serves its new sharing route. Do not deploy the frontend before the migration and backend are ready.

5. Deploy Vercel staging using the existing deployment script:

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
)
```

6. Smoke test two eligible student/tutor accounts: share a public tutor, future class, published course, public employer job and community post; check both repost methods, duplicate prevention, counts, undo, message recipient, copy, external apps, public/private changes, video playback, certificate opt-in, owner-only portfolio and certificate. Verify moderation under a signed-in super admin with MFA. Confirm review/announcement cards have no sharing menu. Use separate deployment branches for production; no direct production changes are included.

# TuLinkUp Phase 13 — Course marketplace improvements

Built on the exact Phase 12 full archive. No live deployment performed. Existing free-course publication and eligibility, lesson progress, gradebook, notifications, discussions, Mux and Supabase integrations remain in place.

## Audit and implementation

The existing catalog supports search, levels, course overview, enrolment and My learning; the public community/tutor marketplace has its own unrelated media and review features. The course catalog did not have the requested marketplace features. The implementation adds only course-specific state and reuses the course authentication, visibility, scope, ownership, enrolment, signed Mux video and catalog paths.

- **Ratings and reviews:** enrolled verified learners may give a rating of 1–5 with optional plain text (2,000 characters), update or remove their single review per course/scope. The owner and non-enrolled viewers cannot review. Cards and course overview show average rating and count; review list is paginated (10). Inactive, ineligible and blocked authors are excluded from displayed counts and reviews. No review incentives, refund workflow or administrator review moderation in this phase.
- **Course thumbnails:** draft builder → Course marketplace → Manage marketplace → choose JPG, PNG or WebP up to 5 MiB. Browser crops/resizes 480×270; backend re-encodes to bounded WebP (up to 36 KB, 48,000 base64 characters) and strips image metadata. Stored privately in a scope-specific SQL row and served within authorized course cards; no new storage bucket, upload endpoint, dependency or arbitrary remote image URL. The existing card/overview still works without a thumbnail. Very detailed or invalid images can be rejected; choose another image.
- **Promotional videos:** reuse existing Recorded video upload and Mux worker. Upload a short introductory video to a lesson (up to five minutes for promotion), wait for Ready, select the lesson and choose Use selected video as promotion in marketplace settings. One explicit ready promo asset per course/scope. It is the full chosen video, not an automatically clipped excerpt. This implementation intentionally does not introduce a second video-upload pipeline or a standalone promotional-only video asset; an introductory lesson can hold the promo.
- **Free lesson previews:** select a saved lesson and choose Use as free preview. One designated lesson per course/scope; notes and the explicitly selected ready video are available to verified users who have not enrolled. No assessment answers, submissions, resources/PDFs, discussions, attendance or progress tracking. Replacing/adding a video does not automatically expose it; update the preview to explicitly select the new ready media. Signed URLs are issued by the existing Mux service only after SQL authorizes the specific media. Removing preview/promo, changing scope or unpublishing blocks new tokens; existing signed tokens remain valid until their normal expiry. Use the existing private draft workflow to change settings; republish to expose them.
- **Wishlists:** Save to wishlist on catalog cards/overview, private Wishlist tab with existing catalog search and filters, remove from wishlist, idempotent save. Maximum 500 saved courses per user/scope. Unpublished/blocked courses are hidden instead of exposed; retained saves may reappear when eligible again.
- **Course sharing:** native browser share or clipboard link; manual copy fallback. Links target the existing canonical course overview on the current origin. The existing verified-account login requirement remains (no public/anonymous course access or social metadata generation).
- **Related courses:** up to four published, visible courses of the same subject or instructor; exact case-insensitive subject first, then matching difficulty, then recent publication. Excludes current course, respects scope and blocks. No AI or personalization tracking.
- Migration 131 adds three RLS-protected tables and one backend-only marketplace RPC. Existing course_card and course_catalog functions are extended by preserving their previous definitions/fields and adding marketplace fields and wishlist view. No new external providers or secrets. Direct table access not granted. Existing rate limits and request body caps remain unchanged.
- Instructor analytics and administrator moderation are Phase 14, not part of this phase.

## Verification

- Backend non-integration tests: 1,739 passed, zero failed; four new marketplace validation/signing/thumbnail/catalog tests.
- Frontend tests: 506 passed, five failed. The same five known pre-existing profileAccess.test.cjs failures (CoursePortfolio mock). New marketplace proxy test passed.
- Changed frontend ESLint and production Next.js build: passed.
- Isolated PGlite fixture: 153 assertions passed, including earlier phase regressions and marketplace eligibility, unique reviews and rating aggregation, blocked-review privacy, scoped explicit previews, draft settings lock, wishlist catalog, related courses, private grants and removal/unpublishing access. The local fixture simplifies unrelated full-schema dependencies; actual Supabase migration is not run here. The placeholder SQL thumbnail tests storage/visibility, not image decoding; backend tests verify actual WebP encoding.
- Rollback-only staging assertions provided in backend/tests/courses/131_course_marketplace_assertions.sql; needs an approved staging tutor. It uses synthetic Mux metadata and does not call providers. Real thumbnail upload, browser/device UI, signed Mux playback and share behavior still require staging testing. Previously observed Phase 10 Render deadline-worker warning remains an operational item not independently verified.

## Installation on existing release/staging

Ensure migration 130 is already applied, make a staging backup, download the ZIP to Downloads, then run in macOS Terminal. Apply only the Phase 13 patch, not a full worktree overwrite. Stop if the branch or patch check fails. Existing unrelated local changes must not be staged; do not reset or force.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
mkdir -p ~/Downloads/tulinkup-phase13
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-Phase13-20261218.zip -d ~/Downloads/tulinkup-phase13
git apply --check ~/Downloads/tulinkup-phase13/phase13-update.patch
git apply --index ~/Downloads/tulinkup-phase13/phase13-update.patch
git diff --cached --check
git diff --cached --stat
)
```

Run migration once in the staging Supabase SQL Editor:

```bash
cd ~/Developer/tulinkup-deployment
pbcopy < backend/migrations/131_course_marketplace.sql
```

Expect success/no rows. Then run rollback-only assertions in a new SQL query:

```bash
pbcopy < backend/tests/courses/131_course_marketplace_assertions.sql
```

Expect **Phase 131 assertions passed**. Stop on an error; do not rerun earlier migrations.

```bash
(
set -e
cd ~/Developer/tulinkup-deployment
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
git commit -m "Improve course marketplace with reviews previews and wishlists"
git push origin release/staging
)
```

Wait for the Render staging backend to deploy the new commit (manual deploy if auto deploy is disabled). Then deploy the staging frontend via the existing script:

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

1. Tutor: open private draft builder, manage marketplace, upload a thumbnail and choose a free preview lesson. Upload a short intro video through Recorded video and set it as promo after Ready.
2. Publish course. As verified non-enrolled user, see its thumbnail, play promo/free preview, confirm no other lesson or assessment access.
3. Add/remove wishlist and check persistence across refresh/login. Share the course URL and open as a different verified account.
4. Enrol, submit a review, edit it and verify rating/count changes; remove it. Ensure non-enrolled user and course owner cannot review.
5. Publish another course in same subject; check related course recommendations. Test blocks and private/unpublished content.
6. Verify prior course learning, gradebook, discussions and access rules; test video playback on a real phone.
7. Confirm Render worker health; staging only. Do not promote until accepted.

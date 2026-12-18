# TuLinkUp Phase 11 — Video learning experience

Implemented against the exact Phase 10 full archive. The existing Mux signed HLS workflow, responsive native video controls, course publication, course grading, completion, certificates and Phase 10 notification infrastructure are preserved. This is a source update, not a deployment.

## Audit and changes

- Existing prior functionality: enrolled users already resume the last opened lesson through scoped enrolments, My learning and Continue learning links. Existing video preview also restored position in memory after signed playback-token refresh. There was no durable per-video checkpoint, explicit speed control, instructor caption authoring or automatic video-driven completion.
- **Resume video**: private, scoped checkpoint per learner and immutable ready media ID; saves position and merged played ranges every ~20 seconds during playback, when paused, on page hide/unmount and on ending. Reopening the same lesson resumes its saved position, including on another device. A completed/end-position video starts from the beginning for replay. Concurrent clients merge coverage; the last arriving checkpoint determines resume position. Rapid navigation/connection failure may lose the final unsent checkpoint.
- **Captions and subtitles**: instructor can upload, replace and remove up to four timed WebVTT (.vtt) language/type tracks (32 KB each) under Recorded video in a private draft with ready media. The learner retrieves only authorized tracks and can select a track or Off; native player controls also remain available. A simple plain-text WebVTT subset is supported: no style regions, HTML markup, external references or automatic translation/transcription. Captions are private in SQL; no public caption URL or new storage bucket. Existing embedded tracks may also be available in the native HLS player. Changes require returning the course to draft if already published, consistent with existing authoring rules.
- **Playback speed**: explicit rate choices 0.5×–2×; speed is retained across token renewal within the mounted player.
- **Automatic lesson progress**: played intervals are merged rather than counting a seek as watched. Ending a video with at least 90% cumulative coverage invokes the existing Phase 9 completion function, preserving passing grades, quiz and live attendance/makeup requirements, certificate eligibility and once-only Phase 10 completion notification. If assessments are outstanding, complete them then use the existing Mark lesson complete button or finish the video again. Existing manual completion remains available; this is learning telemetry, not exam proctoring or verified attendance. The server validates bounds, authorization and readiness but cannot certify actual human attention from browser telemetry. Coverage is tracked in whole seconds and is approximate.
- **Continue learning**: the existing last-opened lesson navigation is reused, now paired with saved per-video position and watched percentage. Existing catalogue order and course/lesson completion semantics remain unchanged.
- **Mobile experience**: responsive inline 16:9 player, existing HLS.js/native HLS fallback and mobile-friendly wraparound speed and text-track selectors. Real iOS/Android device playback still requires staging testing. No native app or offline functionality was added.
- Migration 129 adds two RLS-protected tables, one narrowly granted SECURITY DEFINER RPC, no new dependencies or secrets. The original Phase 9 and Phase 10 SQL functions remain unchanged.

## Verification

- Backend unit suite (non-integration): 1,732 passing, zero failures. Three new Phase 11 service/validation tests.
- Frontend suite: 504 passing, 5 failing. Same five pre-existing `profileAccess.test.cjs` failures involving the unchanged CoursePortfolio mock as Phase 9/10; three new proxy/range tests pass.
- Next.js production build and changed frontend ESLint: passed.
- Isolated PGlite fixture: migrations 100/101/127/128/129 applied with notification dependencies, 77 assertions passed including Phase 9 and 10 regression checks, caption ownership, scope, persistent position, range union, seek protection, Phase 9 gate and Phase 10 deduplication. The fixture simplifies auth and external provider/migration dependencies. Actual Supabase full-schema test not executed here.
- Staging rollback-only assertions: `backend/tests/courses/129_course_video_learning_assertions.sql` requires an approved staging tutor; synthetic ready video metadata does not contact Mux.
- Live signed playback, cross-device resume, native mobile HLS/CC, actual captions rendering and reminder/grade/certificate delivery still require real staging verification. The previously observed Phase 10 Render deadline-worker warning remains a separate unresolved operational investigation; the database diagnostics passed but the actual backend worker was not independently verified.

## Install on existing release/staging

Use only the supplied patch generated against the exact Phase 10 archive, not an overwrite of your existing Git worktree. Your unrelated TutorCommunityProfile.js edit is not part of this update. Preserve .env files and existing provider settings. Do not apply if you made changes to the same files; review any failed patch check.

```bash
cd ~/Developer/tulinkup-deployment
git branch --show-current
git status --short
mkdir -p ~/Downloads/tulinkup-phase11
unzip -o ~/Downloads/TuLinkUp-Full-Codebase-Phase11-20261218.zip -d ~/Downloads/tulinkup-phase11
git apply --check ~/Downloads/tulinkup-phase11/phase11-update.patch
git apply --index ~/Downloads/tulinkup-phase11/phase11-update.patch
git diff --cached --check
git diff --cached --stat
```

Expect branch release/staging; stop if another branch or unrelated staged changes are present. Do not use force/reset.

### Supabase first

Back up staging. Migration 128 must already be applied. In your staging Supabase SQL Editor, apply migration 129 exactly once. Then run the rollback-only assertions.

```bash
pbcopy < backend/migrations/129_course_video_learning.sql
# Paste into Supabase SQL Editor and run; expect success/no rows.
pbcopy < backend/tests/courses/129_course_video_learning_assertions.sql
# Paste into a new Supabase query and run; expect Phase 129 assertions passed.
```

Do not rerun 127/128 or promote to production.

### Local verification

```bash
(cd backend && node --test $(find tests -name '*.test.js' ! -name '*.integration.test.js' | sort))
(cd frontend && node --test tests/course-*.test.mjs)
(cd frontend && npm run build)
```

If packages are not installed, run npm ci from each respective directory. No dependency files have changed.

### Commit and deploy (only after staging migration passes)

Use your established script, not the manual repository-root Vercel CLI path that previously failed to find the lockfile. Confirm the script exists and targets staging. This is your local script, not a bundled or independently audited script; check its behavior before running, especially if working tree changes exist.

```bash
(
set -e
cd "$HOME/Developer/tulinkup-deployment"
test "$(git branch --show-current)" = "release/staging"
git diff --cached --check
git diff --cached --stat
test -f "$HOME/Downloads/delivery126/deploy-frontend.sh"
git commit -m "Implement Phase 11 video learning experience"
git push origin release/staging
echo "Verify Render staging backend has deployed this commit before continuing."
)
```

Confirm Render's successful staging deployment of the new commit. Then:

```bash
(
set -e
cd "$HOME/Developer/tulinkup-deployment"
test "$(git branch --show-current)" = "release/staging"
test -z "$(git diff --cached --name-only)"
bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging
git status --short
)
```

Existing COURSES_ENABLED, NEXT_PUBLIC_COURSES_ENABLED, Mux credentials and origin configuration remain unchanged.

## End-to-end staging checklist

1. Draft course: add a valid ready Mux video, upload a plain .vtt English caption and a second-language subtitle track; replace/remove one; verify tutor preview, playback rates, caption language and Off.
2. Publish and enroll with separate verified accounts. Unauthorized accounts cannot view video/tracks or save progress. Tutor preview does not change progress.
3. Watch at least 25 seconds, pause, leave and open Continue learning on the same account; confirm position restoration. Repeat in another browser/device. Confirm another student starts at zero.
4. Try seeking directly to the end: automatic completion must not occur for insufficient played coverage. Watch at least 90% and finish; verify existing assessment/makeup rules still block completion when appropriate. Complete requirements, press Mark lesson complete or finish video again; verify certificate and single completion notification.
5. Check native mobile playback, portrait/landscape, captions and 0.5–2× speeds. Signed URL refresh must preserve position and playback speed.
6. Verify earlier grading, course announcements, reminders and unrelated tutoring, community, meetings, campus and jobs workflows.
7. Replace an old video in a draft before republishing; new media starts at zero and older checkpoints do not attach to it.

## Repeat isolated database fixture

```bash
CODEBASE="$PWD"
mkdir -p /tmp/tulinkup-phase11-test
cp backend/tests/courses/phase11-local-smoke.mjs /tmp/tulinkup-phase11-test/
(cd /tmp/tulinkup-phase11-test && npm install --no-audit --no-fund @electric-sql/pglite && node phase11-local-smoke.mjs "$CODEBASE")
```

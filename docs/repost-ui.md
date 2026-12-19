# Rich repost and sharing UI (migration 138)

Baseline: full content-sharing delivery, migration 137. This update preserves its supported kinds and privacy rules. It adds no new tables, media uploads, or engagement records.

## Implementation

- Learning Feed's For you filter merges loaded originals and reposts by their own creation timestamps. Reposts remains a dedicated filter. The post renderer is reused for direct shared links and reposts, including the original video player, resource links, questions, relative times, reactions, comments and bookmarks. All interactions use the original post ID, and signed video playback stays behind the existing media endpoint.
- The common post action row combines reaction, comment, repost, share and save, when permitted. Share uses a native modal dialog on desktop and a bottom sheet on small screens. Repost has its own dialog with options to repost, add thoughts, or undo. Active states and counts are synced across visible instances; zero counts are omitted and feedback disappears automatically.
- Course, tutor, group class, public opportunity and shared certificate reposts use the existing visual components where available, with navigation to the original details/enrollment or verification page. Course image data, approved tutor photo/review aggregate, job logo reference and other public presentation metadata come from the existing permission-checked resolver.
- Migration 138 replaces two existing functions without altering their grants. It includes original renderer metadata in feed results and adds a bounded status action (20 targets per request). The service validates the action, authenticated viewer, scope and feature flags. Existing block, visibility, discoverability, moderation, expiry and ownership rules remain active. No signed playback token or provider asset/playback identifiers are returned in the repost metadata.
- Reposts and original posts remain independent paginated queries; the merged view uses the loaded page boundaries to avoid showing older records before a newer unloaded page. Repost pagination retains the existing offset mechanism; concurrent inserts/removals can shift pages. Focus and mutation refresh the first page.

## Staging installation

Use the standalone patch on release/staging at the migration-137 delivery baseline. Check the branch and index, then apply with git apply --check --index and git apply --index. Use the existing Git/Render/Vercel deployment pipeline; do not replace your repository or environment files with this archive.

1. Apply `backend/migrations/138_rich_repost_feed.sql` in the staging Supabase SQL editor. It should finish successfully without returning rows.
2. Run `backend/tests/courses/138_rich_repost_feed_assertions.sql` in the same SQL editor. The fixtures roll back; expect **Repost UI 138 assertions passed**. The course/certificate section conditionally skips if there is no approved tutor. Stop on any error.
3. Commit and push the staged patch to release/staging. Wait for Render to deploy the updated backend before deploying the frontend.
4. Run the existing Vercel staging script: `bash "$HOME/Downloads/delivery126/deploy-frontend.sh" --staging`.
5. Verify with two test accounts: repost an existing video, watch from its repost, react/comment/save on one appearance and check the other, test Undo and Repost with thoughts, test mobile and desktop dialogs, ensure a followers-only or blocked original cannot be reposted, verify course/job/tutor cards and the dedicated Reposts filter.

## Verification and limitations

- Local frontend regression: 544 passes; backend non-integration regression: 1766 passes. Production Next.js build with community/video/course flags enabled passed.
- The SQL migration was reviewed against the existing migrations/controllers, and rollback-only assertions cover old privacy behavior, complete post metadata, video references without provider identifiers, batch state and job metadata. No local PostgreSQL service is installed, so SQL execution and live staging behavior must be verified in Supabase. No live deployment or authenticated browser testing was performed.
- There is no existing general-purpose image-post type in migration 137; this update does not introduce image uploading or copy content. Certificates use a compact verification preview, not a document renderer. Public enrollment buttons lead to existing enrollment pages rather than bypassing booking/eligibility.
- No expansion to new content kinds or to private campus resources, ordinary meetings, private portfolios, reviews or platform announcements.

# Author post sharing (migration 139)

Baseline: migration 138 and Repost UI delivery. Apply this incremental patch on top of that version.

- Original authors can share eligible Community posts externally, copy links, and send links in TuLinkUp Messages, without being offered Repost or Repost with thoughts. Other eligible users can still repost.
- Ownership is compared using authenticated user IDs, not display names, even for posts rendered inside repost cards or shared links. The database's existing resolver denies new self-reposts and the service also checks the author identity before attempting writes.
- Existing followers-only, only-me, private-account, discoverability, moderation, block and membership checks are unchanged. Shared community content still requires an eligible signed-in account to view; this does not make private or community content anonymously accessible. Users must change the visibility of followers-only posts to Community (and satisfy account visibility settings) to share them.
- The rule only changes community posts. Courses, certificates, tutor profiles, open jobs and group classes retain their prior rules. Legacy self-reposts remain stored for moderation/audit and undo, but are excluded from learning feeds, active state and visible counts. No records are deleted.
- Feed responses now include the viewer's own active repost reference, used as fallback by all appearances of the same target while batch status is loading. Mutation responses and events synchronize active states and visible counts; target and batch status refresh remains authoritative. Own reposts are labelled "You reposted" to distinguish different accounts with the same name. A post still requires the existing authorization checks before any action.
- The exact cause of the staging example's incorrect active indicator was not independently reproduced with the signed-in user; this update strengthens the affected synchronization paths.

## Installation

1. Use the supplied standalone patch against the migration-138 baseline on release/staging, checking the branch and clean index before applying it.
2. Run backend/migrations/139_author_post_sharing.sql in staging Supabase.
3. Run backend/tests/courses/139_author_post_sharing_assertions.sql; expected result: Author post sharing 139 assertions passed. Fixtures roll back; course/certificate tests may skip if no approved tutor is available. Stop on any error.
4. Commit/push release/staging, wait for Render to update, then deploy frontend using the existing Vercel staging script.
5. Test both accounts: share own Community post, confirm no Repost menu, confirm followers-only/only-me cannot be shared, repost another author's video, ensure original and repost show Reposted, undo and verify state/counts. Verify existing job/course/certificate flows and external share links.

## Verification

Local frontend 548 tests passed, backend 1,767 non-integration tests passed; production frontend build passed. SQL reviewed against migration 138 and checked by rollback-only fixture assertions supplied for staging; no PostgreSQL server available locally. Not deployed and no authenticated staging browser test performed.

# Employer official support inbox — migration 140

Baseline: Employer Logo delivery, migration 139. Existing applicant conversations, employer auth, public branding and hiring workflows remain intact.

## Changes

- The employer's Messages page contains TuLinkUp Support and Applicant messages. The support thread identifies official administrators, retains messages, supports replies, read receipts, unread badge and a paginated history. Opening the thread marks incoming messages on the displayed page as read. Unread support count is included in the overview's unread total, and the Notifications page links to the most recent official message. Sidebar and mobile menu expose the support unread count. The inbox and unread count refresh every 45 seconds while visible, on focus and on successful actions.
- Review text is no longer displayed as a persistent overview/company banner. Approval status remains in the sidebar. Declined accounts receive an action link to their review. Pending, new and declined verified employers can open official support but cannot access applicant conversations or approved-only recruitment functions.
- The administrator's existing Recruitment safety / Employer approvals page gains an official employer support inbox (unread, recent threads, pagination, send and read), and each review card can open its employer's support conversation without changing account status. Saving an approval, decline or suspension automatically archives its review note.
- Migration 140 introduces one private RLS-protected table, a review trigger, and a dedicated RPC. Only the backend role can execute the RPC; it verifies the existing scoped employer session or super-admin MFA governor. Employer requests cannot choose their company, and read receipts are scoped to incoming messages for that company. Writes are rate-limited and retry-idempotent.
- Existing latest review reasons are copied to the inbox once (no duplicate review email). Previously overwritten reasons cannot be recovered. Future review history is retained. Direct administrator messages enqueue a generic email notice using the existing recruitment email worker; the message body is not emailed. No new worker or service is required.
- Suspension continues to revoke sessions, close postings, and prevent login. Suspension review messages are retained for the administrator and possible later reactivation; employers receive the existing suspension email with clearer wording. The inbox does not bypass suspension. Other security and approval gates remain unchanged.

## Staging rollout

1. Apply the standalone patch on release/staging after the Employer Logo update.
2. Run backend/migrations/140_employer_support_messages.sql in staging Supabase.
3. Run backend/tests/institutions/140_employer_support_messages_assertions.sql. It uses rollback-only fixtures and checks existing review integration, unread state, replies, idempotency, email queue, scope isolation, denied cross-company access, admin MFA, preapproval support without applicant access, and suspension. Expected: **Employer support 140 assertions passed**. Stop on error.
4. Commit and push release/staging, wait for Render to deploy the updated recruitment service, then run the existing Vercel staging deployment script.
5. Verify the existing Inovenatic review appears in Messages → TuLinkUp Support; the old overview text is gone. Check unread count before/after opening. Send a test reply, confirm the administrator's Recruitment safety page displays it and allows a response, confirm email notification and the employer's Notifications link. Confirm Applicant messages remain separate, and test pending/declined accounts and a second unrelated company. Verify mobile and desktop layouts.

## Verification

Frontend: 553 tests passed. Backend: 1,769 non-integration tests passed. Production Next.js build and changed-file ESLint passed. Patch applies to the prior full delivery. No local PostgreSQL server is installed, so migration execution/rollback-only SQL assertions require staging Supabase. No authenticated staging browser test, email delivery test, or deployment was performed. History uses offset pagination; concurrent messages can shift the older pages.

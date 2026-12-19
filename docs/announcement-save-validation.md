# Announcement save validation fix

The editor preview previously showed Learn more for a destination without
a label, but the request sent null for the label. Migration 136 and the
existing Express validator require both action fields or neither.

The editor and Next.js proxy now normalize a missing/blank action label to
Learn more when a valid destination is supplied. Both absent fields remain
null. Custom labels are preserved. A label without a destination, unsafe URLs,
invalid publication/expiration dates, empty title/message and length violations
produce actionable validation messages. The server's database constraints,
authentication, moderation and notification settings remain unchanged.
A shared validation helper also supplies the announcement card URL safety check.

Tests include the reported announcement text, default/custom/no-action cases,
date/link validation, proxy forwarding, and compatibility with the unchanged
Express parser. 539 frontend tests passed; targeted ESLint and production build
passed. Live staging saving was not tested.

Requires PlatformAnnouncements update and migration 136 already installed.
Apply announcement-save-update.patch with git apply --check --index then
git apply --index. Inspect, commit and push release/staging; redeploy Vercel.
No new SQL migration or manual Render redeployment is needed.

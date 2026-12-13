# Configurable pricing — staging browser and release checklist

Do not run these checks against production. Keep payments, tutor transfers and invitations disabled. Obtain explicit staging rollout approval and preserve the old settings and historical records.

Before activation: deploy compatible backend/frontend after 039/040, confirm the public rules endpoint returns version 1, existing $25/$10/20% limits, and the admin editor is preview-only. Test profiles, bookings, classes, existing classroom entry, and auth. Confirm old instances and routes cannot write, then apply 041. Recheck with editing disabled. Only then explicitly set PLATFORM_PRICING_EDITING_ENABLED=true on the staging backend.

After activation:
1. Super Admin sees Edit pricing in Settings.
2. Delegated Settings Reader sees read-only information; direct PATCH forbidden.
3. Student and tutor cannot access settings mutation.
4. Try cancelling the WebAuthn prompt. Settings remain unchanged.
5. Invalid range, commission over 50%, fractional percentage and inconsistent group capacity are rejected.
6. Valid temporary change: private max $30, group max $12, capacity 25, gross cap $150, commission 25%. Tutor share is 75%. Leave minima at zero and all payment flags untouched. Confirm the security key.
7. Refresh settings, ensure version advanced once and values persist. Audit logs contain before/after, actor and reason.
8. Two simultaneous administrator tabs: stale version cannot overwrite a newer update.
9. Tutor edit profile sees $30 maximum and 75/25 earnings preview; $30.01 rejected by server.
10. New free private booking succeeds; paid booking remains blocked. Existing booked price and 20% share remain unchanged.
11. Draft group class at $12 supports up to 12 students at $150 gross cap. Free class supports up to 25; invalid price/capacity rejected.
12. Previously published class retains its stored terms. New class published after rule change records 25% commission, and prior enrollments retain stored amounts.
13. Classroom links for eligible existing free sessions still work. Payment checkout and payouts remain blocked.
14. Set previous settings back through the authenticated editor, not direct SQL; confirm restoration and audit. New agreements created during the temporary change still retain their negotiated terms. Use synthetic staging test accounts only; do not create paid orders.
15. Stop editing by setting the flag false if any check fails. Never downgrade schema or rewrite historical monetary amounts after nonlegacy agreements exist.

This is a test plan, not evidence of completed browser verification. Record each result before public-launch decisions.

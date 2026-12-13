# Step 6A — configurable pricing schema (local only)

Migration 040 follows 039. It widens absolute bounds without changing the current settings, historical monetary values, or payment flags. The proposed safety ceilings are CAD $100/hour, $50/student, 50 students, $1,000 maximum class revenue and a whole-number 0–50% platform commission. Current defaults remain CAD $25/hour, $10/student, 20 students, $100/class and 20% commission.

The temporary fixed-20 snapshot checks and legacy payments 20% equation are replaced by a 0–50% snapshot bound. The exact split checks installed in 039 remain in force. Snapshot column grants are limited to the existing backend role; settings RLS and price UPDATE privileges remain locked. No new access is given to public/anonymous/authenticated roles.

The regression fixture is synthetic, not a complete hosted schema. Before release, verify actual role attributes, effective table/column grants, policy definitions, constraints and triggers. Separate activation must review administrator proof consumption, audit recording, database writes, historical snapshot preservation, legacy writer containment and regression. Do not run 039 or 040 on hosted Supabase until that review has been completed and the operator has approved staging. Keep payment and transfer flags false.

Rollback: migrations are transactional. Before any nonlegacy writes, application code may remain at the old baseline while schema changes are additive/compatible; old writers must be stopped before enabling pricing changes. After nonlegacy pricing exists, do not roll back to code that assumes 20% or shrink database bounds, as that would invalidate agreements. Disable editing and use a reviewed forward fix. Never rewrite existing prices or commission snapshots.

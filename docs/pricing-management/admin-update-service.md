# Phase 3 — administrator pricing update service

## Current state
The PATCH /api/admin/settings route is protected by the existing authentication
and Super Admin middleware. The update service independently checks role,
transaction-level current administrator authorization and current settings
version, then binds the existing one-time authenticator proof to the precise
pricing payload. It records before/after settings using PLATFORM_SETTINGS_UPDATED
and the existing audit transaction. Payment and transfer flags are not mutable.
The production entry point and issuance of pricing step-up proofs are
deliberately fail-closed (EDITING_ENABLED=false). Migration 039 is local only.
This phase does not modify RLS, database grants, the database price limits or UI.

## Proposed hard safety ceilings (not current defaults)
Private maximum CAD 100/hour; group CAD 50/student; group capacity 50;
group maximum gross CAD 1,000; platform commission whole percentages 0–50.
The current marketplace values remain CAD 25/hour, CAD 10/student,
20 students, CAD 100 maximum gross and 20% commission.
Review and approve these absolute limits before enabling the feature.
The minimum price should apply to paid offers, keeping free tutoring available
when enabled; the existing marketplace pricing validation must be updated
accordingly before activation.

## Future steps
Update agreement snapshots, checkout and classroom validation, public pricing
rules, and frontend settings and earnings previews. Add the subsequent reviewed
migration that relaxes legacy constraints within approved ceilings, and narrow
settings write access. Ensure old deployments cannot accept new rules incorrectly.
Test actual transactions and step-up proof consumption against disposable
PostgreSQL as well as browser/API permissions, audit logs and stale saves.
Only then open the mutation gate and deploy to staging. No paid mode activation.

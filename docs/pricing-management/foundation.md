# Administrator pricing management — foundation

## Status
Local calculator preparation only. Existing pricing defaults, payment feature flags,
settings validators, authorization, frontend, and database constraints are unchanged.
No administrator can change rates yet. Do not deploy this as the finished feature.

## Database findings (staging schema reviewed)
- platform_settings forces 20.00% commission, private maximum CAD 25/hour, group
  maximum CAD 10/student, group maximum revenue CAD 100, capacity 20.
- tutor_profiles and bookings have fixed hourly rate checks.
- group_classes and group_class_enrollments have fixed price checks.
- group_classes also has fixed capacity and maximum gross revenue checks.
- payments enforces exactly ROUND(amount_cents * 0.20), as well as nonnegative
  cents and the sum of the tutor and platform shares. Retain the sum constraint.
- Currency and status constraints must remain intact.

## Plan for the next implementation stages
1. Inventory actual column types, trigger definitions, database grants and RLS before
   writing or applying a migration. Inspect aggregate legacy snapshot consistency
   without exposing account data.
2. Design immutable per-booking and per-enrollment commission percentage snapshots,
   backfilled to 20% only where legacy evidence confirms that rule; record the same
   percentage on the corresponding payment. Agree on reasonable absolute safety
   ceilings distinct from admin-configurable marketplace limits. Preserve existing
   published class terms and already-agreed prices; do not reprice prior bookings.
3. Refactor checkout, payment validation, webhook and classroom eligibility to
   validate stored agreed terms rather than current marketplace pricing; preserve all
   free/paid guards, enforce payment revenue conservation and retain existing IDs.
4. Update dynamic rate and commission configuration validators and expose safe
   read-only pricing rules to tutor/booking/group UI. Implement new bookings and
   enrollment snapshots transactionally, including concurrency checks.
5. Add Super Admin-only settings PATCH and existing step-up authentication,
   transaction-level authorization, stale-write protection, immutable audit history,
   and a reason for change. Keep payment activation controls out of the request.
6. Add editable fields and computed tutor percentage to the existing settings page.
   Run disposable PostgreSQL tests, full pricing/security regressions, frontend
   build and staging review. No hosted migration or deployment until approval.

## Whole percentage foundation
The calculator accepts integer percentages 0–100, with complementary tutor
share, and uses exact cent rounding. This mathematical range is NOT an approved
administrator policy range. The actual permitted commission range, future limits
and free-tutoring handling must be defined before activation.

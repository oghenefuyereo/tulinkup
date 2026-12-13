# Phase 2 — historical commission snapshot preparation

## Evidence from staging schema (operator-provided)
The commission is presently numeric(5,2) fixed to 20.00, and the tutor share is a
generated column computed as 100.00 minus that value. There were 19 bookings,
3 group enrollments and 0 payments; no inconsistencies were detected in the
aggregate historic split review. Existing platform settings RLS allows select
and lock acquisition but denies backend updates through its WITH CHECK policy.

## Changes in migration 039
- Add an initial pricing version to the singleton settings row.
- Record the legacy 20% commission on bookings, group classes, enrollments and
  payments without changing any existing cents or statuses.
- Preflight under transaction locks checks the legacy settings, disabled paid
  tutoring and transfers, and historical splits again.
- Add consistency checks for complete snapshots; preserve all-null legacy free
  or incomplete financial triples rather than inventing amounts.
- Temporary snapshot constraints only permit 20%; legacy fixed-price and
  commission checks and current database privileges remain intact.

## Rollout and limitations
This is an additive, local review migration. Do not apply to staging or deploy
as the finished feature. It does not grant administrator write access or
implement immutability after activation. A following migration must enable the
approved pricing ranges, protect agreement terms and grant narrowly scoped
settings access alongside the step-up protected endpoint.
The existing application continues to read its old pricing policy; historical
validation, booking/enrollment creation, class publication, payments and
classroom eligibility must be refactored before variable pricing is enabled.
Existing published group classes keep their commission terms; changes to
future draft classes may use the then-current settings. Existing amounts are
never recalculated by migration 039. If the historical preflight fails, stop;
do not repair records by guessing.

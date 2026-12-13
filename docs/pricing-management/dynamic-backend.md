# Phase 5A — dynamic backend integration

The existing pricing configuration remains read-only and the activation gate
remains closed. This local phase requires migration 039 before use with a real
database; migration 040 and subsequent frontend work still must be reviewed.

- Read current pricing from the settings singleton and lock it for agreement
  creation, tutor price writes and class publication.
- Paid minimum prices do not reject a zero-price offer; free and paid booking
  availability continue to be checked independently.
- Snapshot booking and group enrollment commissions. Draft class terms are
  refreshed when edited and published; published class terms govern later
  enrollments. Paid enrollment/booking creation remains disabled.
- Use stored agreement percentages and absolute safety limits when validating
  existing checkout, webhook, and classroom amounts, not current marketplace
  limits. Legacy readers without a snapshot retain the historical 20/80 rules.
- Expose safe no-cache public pricing at GET /api/tutors/pricing without admin
  identifiers, timestamps or transfer controls.

Targeted tests exercise pricing, webhook financial validation and classroom
eligibility. They do not replace integration tests against the complete schema,
real browser checks, or the future migration and permission rehearsal.

Pending: dynamic frontend consumers and price-change UX; final database checks
and permissions; RLS/step-up/audit transactions; tests against existing data;
controlled staging deployment. Do not activate payment mode.

Potential UX issue to resolve next: a tutor whose stored rate falls outside new
marketplace limits must be told to adjust it, rather than displaying it as free
or silently overwriting their preferred rate. The public and private frontend
must display this status explicitly and retain the tutor's old rate for editing.

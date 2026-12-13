# Phase 4 — Settings pricing editor

The existing Admin Settings cards remain in place. Only a Super Admin sees the
pricing editor. It parses CAD decimal input into exact integer cents, validates
the proposed limits, displays the calculated tutor share, and supports cancel.
The protected proxy rejects untrusted origins, malformed requests and missing
security-key proof. Successful save responses must match the submitted values
and incremented version. Unconfirmed or stale saves require a refresh.
The read response supports legacy deployments with no pricing-version column;
the editor is still preview-only until the backend explicitly enables saving.
No payment toggles are added. No hosted database or deployment changes.

Before activation: integrate dynamic pricing throughout the public marketplace
and tutor dashboard; protect agreement snapshots and payment validation;
complete the migration and DB authorization tests; enable saving only after
a final staging rollout review. The proposed ceilings from phase 3 are not
a change to current marketplace prices.

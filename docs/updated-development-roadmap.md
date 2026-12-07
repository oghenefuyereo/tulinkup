# TuLinkUp development roadmap

Step 21 added local RBAC and administrator management. Step 21.2 reviewed the uncommitted implementation. Step 21.3 hardens the confirmed authority, session, invitation and migration boundaries on the isolated RBAC branch. The legacy remediation checkpoint and its migration 018 remain separate. Deployment and hosted rollouts require separate approval.

## Stage-level testing

Each implementation stage runs targeted tests for its changed behavior and security boundaries. Shared changes trigger the relevant regressions. Releases require migration and rollback rehearsal on isolated infrastructure. Broad security, performance, load, penetration and end-to-end validation are pre-launch work. Keep `EMAIL_VERIFICATION_REQUIRED=false`, administrator invitations disabled outside explicitly approved synthetic fixtures, real background checks disabled, and public verified badges disabled through this work.

## Required upcoming phases

| Phase | Scope and exit goal |
| --- | --- |
| Step 21A | Remediate tutor and administrator background verification. Reproduce the failed **Start review** action and reconcile UI, API and database status transitions. Exercise manual and Certn sandbox workflows and their audit events. |
| Step 21B | Enforce mandatory administrator MFA and sensitive-action reauthentication. Demonstrate secure enrollment, factor recovery and server-side denial of password-only privileged requests. |
| Step 21C | Implement independently recoverable emergency administrator access. Rehearse loss of the primary mailbox, device and factors with separate credentials and operator custody. |
| Step 21D | Local administrator invitations and management, predefined and custom roles, effective permissions and independent invitee enrollment approval. Hosted delivery, privilege isolation, reservation behavior and audit retention require validation. |
| Step 21E | Run comprehensive security and regression testing on the release candidate. Include real browser credential-flow checks, participant and admin journey coverage, abuse limits and provider-interaction evidence. |
| Step 21F | Implement tutor application, screening and approval management. Provide appropriately authorized administrators with complete tutor profiles, qualifications, screening questionnaire answers, identity and background verification results, review notes and application approval decisions. Protect sensitive fields and audit access and decisions. |
| Step 21G | Rehearse staging migration, rollback and browser verification. Verify old-binary containment, operator bootstrap and emergency recovery, then complete final security review and release approval. |

The deferred legacy email validation, credential provenance reconciliation, migration 018 deployment and any cohort activation remain separate pre-launch security work.

### Step 21F review boundaries

The future application workspace must give appropriately authorized administrators access to complete tutor professional profiles, educational qualifications, teaching experience, screening questionnaire responses, professional conduct and safeguarding questions, Didit identity results, and manual and Certn background results. It must support private review notes, requests for additional information, final approval and rejection, application suspension and revocation, and application history and audit events. Verify identity, background verification and final tutor application approval as three independent decisions. A sandbox result cannot satisfy a live screening or application-approval requirement. Step 21A delivers background status and review remediation only.

### Step 21B handoff

The local Step 21B implementation requires WebAuthn for protected administrator sessions. Launch still requires independent emergency access in 21C, operator enrollment and recovery rehearsal, and enforcement-capable staging rollback in 21G. Step 21E remains responsible for comprehensive platform and security regression. Step 21F remains responsible for full tutor application review and approval, independently of identity and background results.

### Step 21C handoff

Step 21C adds the local, operator-only emergency capability without adding a browser recovery session. Before hosted activation, establish independent founder credential custody, rehearse recovery and revoke/expiry operations, and demonstrate that every reachable administrator path enforces MFA. Step 21A request #8 ownership and staging version/SQL correlation remain pending. Step 21E retains comprehensive testing. Step 21F retains the complete tutor application review scope and independent final decisions. Step 21G retains staging migration, bootstrap continuity, emergency recovery and rollback rehearsal, browser verification and final security review.

### Step 21D handoff

Migration 023 adds role templates, custom role management, grants scoped to platform modules and local invitation delivery. Step 21E must verify shared flows and abuse boundaries. Step 21G must rehearse migration, bootstrap continuity, mandatory MFA, independent emergency recovery, invitation delivery, rollback and final browser validation. Preserve the existing staging ownership and correlation checks for background request #8. Require verified database privilege isolation and audit delivery and retention before hosting the new workflows. Department templates scope actions by module. Tenant and resource isolation and purpose-built finance, refunds and support tools remain future work.

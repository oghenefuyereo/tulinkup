-- Add sandbox-only Certn simulation alongside manual and Didit verification.
-- Existing identity records, constraints unrelated to providers, and audit history are preserved.
BEGIN;
ALTER TABLE public.tutor_verifications
    DROP CONSTRAINT tutor_verifications_provider_check,
    DROP CONSTRAINT tutor_verifications_provider_type_check,
    DROP CONSTRAINT tutor_verifications_provider_session_check,
    DROP CONSTRAINT tutor_verifications_provider_status_check,
    DROP CONSTRAINT tutor_verifications_creation_state_check;

ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_provider_check
        CHECK (provider IN ('manual', 'didit', 'certn')),
    ADD CONSTRAINT tutor_verifications_provider_type_check
        CHECK ((provider <> 'didit' OR verification_type = 'identity')
          AND (provider <> 'certn' OR (verification_type = 'background' AND environment = 'test'))),
    ADD CONSTRAINT tutor_verifications_provider_session_check
        CHECK (
          (provider = 'manual' AND provider_session_id IS NULL
            AND provider_status IS NULL AND provider_failure_code IS NULL)
          OR (provider = 'didit' AND (
            (provider_session_id IS NULL AND provider_status IS NULL)
            OR (provider_session_id IS NOT NULL
              AND provider_session_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND provider_status IS NOT NULL)
          ))
          OR (provider = 'certn' AND provider_session_id IS NULL
            AND provider_status IS NOT DISTINCT FROM 'Simulated Complete'
            AND provider_failure_code IS NULL)
        ),
    ADD CONSTRAINT tutor_verifications_provider_status_check
        CHECK (provider_status IS NULL OR (
          provider = 'didit' AND provider_status IN (
            'Not Started', 'In Progress', 'Awaiting User', 'In Review',
            'Approved', 'Declined', 'Resubmitted', 'Abandoned', 'Expired', 'Kyc Expired'
          )) OR (provider = 'certn' AND provider_status = 'Simulated Complete')),
    ADD CONSTRAINT tutor_verifications_creation_state_check
        CHECK (
          (provider IN ('manual', 'certn') AND provider_attempt_id IS NULL
            AND provider_creation_state IS NULL)
          OR (provider = 'didit' AND provider_attempt_id IS NOT NULL
            AND provider_creation_state IS NOT NULL AND (
              (provider_creation_state IN ('reserved', 'requesting', 'uncertain')
                AND provider_session_id IS NULL AND status = 'pending')
              OR (provider_creation_state = 'associated' AND provider_session_id IS NOT NULL)
              OR (provider_creation_state = 'failed' AND provider_session_id IS NULL
                AND provider_status IS NULL AND status = 'requires_resubmission'
                AND provider_failure_code IS NOT NULL AND provider_failure_code IN (
                  'request_not_sent', 'session_creation_rejected', 'session_absence_confirmed')
                AND verified_at IS NULL AND expires_at IS NULL AND reviewed_by IS NULL)
            ))
        );

-- Synthetic evidence only; no actual document, personal background report, or provider identifiers.
CREATE TABLE public.background_verification_simulations (
  verification_id bigint PRIMARY KEY REFERENCES public.tutor_verifications(id) ON DELETE RESTRICT,
  method text NOT NULL CHECK (method IN ('manual', 'certn')),
  evidence_code text NOT NULL CHECK (evidence_code IN ('sample_document', 'sample_clear_report')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((method = 'manual' AND evidence_code = 'sample_document')
      OR (method = 'certn' AND evidence_code = 'sample_clear_report'))
);
ALTER TABLE public.background_verification_simulations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_verification_simulations
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT, INSERT ON public.background_verification_simulations TO tulinkup_backend;
CREATE POLICY background_simulations_backend_select
  ON public.background_verification_simulations FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY background_simulations_backend_insert
  ON public.background_verification_simulations FOR INSERT TO tulinkup_backend
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.tutor_verifications v
    WHERE v.id = verification_id AND v.provider = method
      AND v.verification_type = 'background' AND v.environment = 'test'
      AND v.status = 'pending'
  ));
COMMIT;

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE certn_removal_ids (
    id BIGINT PRIMARY KEY
) ON COMMIT DROP;

INSERT INTO certn_removal_ids (id)
SELECT id
FROM public.tutor_verifications
WHERE provider = 'certn'
FOR UPDATE;

DELETE FROM public.tutor_verification_events e
USING certn_removal_ids c
WHERE e.verification_id = c.id;

DELETE FROM public.tutor_verification_provider_events e
WHERE e.provider = 'certn'
   OR e.verification_id IN (
       SELECT id FROM certn_removal_ids
   );

DELETE FROM public.tutor_verification_documents d
USING certn_removal_ids c
WHERE d.verification_id = c.id;

DELETE FROM public.background_verification_simulations
WHERE method = 'certn'
   OR verification_id IN (
       SELECT id FROM certn_removal_ids
   );

DELETE FROM public.tutor_verifications v
USING certn_removal_ids c
WHERE v.id = c.id;

ALTER TABLE public.tutor_verifications
    DROP CONSTRAINT IF EXISTS tutor_verifications_creation_state_check,
    DROP CONSTRAINT IF EXISTS tutor_verifications_provider_check,
    DROP CONSTRAINT IF EXISTS tutor_verifications_provider_session_check,
    DROP CONSTRAINT IF EXISTS tutor_verifications_provider_status_check,
    DROP CONSTRAINT IF EXISTS tutor_verifications_provider_type_check;

ALTER TABLE public.background_verification_simulations
    DROP CONSTRAINT IF EXISTS background_verification_simulations_check,
    DROP CONSTRAINT IF EXISTS background_verification_simulations_method_check,
    DROP CONSTRAINT IF EXISTS background_verification_simulations_evidence_code_check,
    DROP CONSTRAINT IF EXISTS background_simulations_method_check,
    DROP CONSTRAINT IF EXISTS background_simulations_evidence_check,
    DROP CONSTRAINT IF EXISTS background_simulations_manual_pair_check;

ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_provider_check
    CHECK (provider IN ('manual', 'didit')),

    ADD CONSTRAINT tutor_verifications_provider_type_check
    CHECK (provider <> 'didit' OR verification_type = 'identity'),

    ADD CONSTRAINT tutor_verifications_provider_session_check
    CHECK (
        (
            provider = 'manual'
            AND provider_session_id IS NULL
            AND provider_status IS NULL
            AND provider_failure_code IS NULL
        )
        OR
        (
            provider = 'didit'
            AND (
                (
                    provider_session_id IS NULL
                    AND provider_status IS NULL
                )
                OR
                (
                    provider_session_id IS NOT NULL
                    AND provider_session_id ~
                    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    AND provider_status IS NOT NULL
                )
            )
        )
    ),

    ADD CONSTRAINT tutor_verifications_provider_status_check
    CHECK (
        provider_status IS NULL
        OR (
            provider = 'didit'
            AND provider_status IN (
                'Not Started', 'In Progress', 'Awaiting User',
                'In Review', 'Approved', 'Declined',
                'Resubmitted', 'Abandoned', 'Expired', 'Kyc Expired'
            )
        )
    ),

    ADD CONSTRAINT tutor_verifications_creation_state_check
    CHECK (
        (
            provider = 'manual'
            AND provider_attempt_id IS NULL
            AND provider_creation_state IS NULL
        )
        OR
        (
            provider = 'didit'
            AND provider_attempt_id IS NOT NULL
            AND provider_creation_state IS NOT NULL
            AND (
                (
                    provider_creation_state IN (
                        'reserved', 'requesting', 'uncertain'
                    )
                    AND provider_session_id IS NULL
                    AND status = 'pending'
                )
                OR
                (
                    provider_creation_state = 'associated'
                    AND provider_session_id IS NOT NULL
                )
                OR
                (
                    provider_creation_state = 'failed'
                    AND provider_session_id IS NULL
                    AND provider_status IS NULL
                    AND status = 'requires_resubmission'
                    AND provider_failure_code IS NOT NULL
                    AND provider_failure_code IN (
                        'request_not_sent',
                        'session_creation_rejected',
                        'session_absence_confirmed'
                    )
                    AND verified_at IS NULL
                    AND expires_at IS NULL
                    AND reviewed_by IS NULL
                )
            )
        )
    );

ALTER TABLE public.background_verification_simulations
    ADD CONSTRAINT background_verification_simulations_method_check
    CHECK (method = 'manual'),

    ADD CONSTRAINT background_verification_simulations_evidence_code_check
    CHECK (evidence_code = 'sample_document');

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.tutor_verifications
        WHERE provider = 'certn'
    ) THEN
        RAISE EXCEPTION 'Certn verification records remain.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.background_verification_simulations
        WHERE method = 'certn'
    ) THEN
        RAISE EXCEPTION 'Certn simulation records remain.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.tutor_verification_events
        WHERE verification_id IN (
            SELECT id FROM certn_removal_ids
        )
    ) THEN
        RAISE EXCEPTION 'Certn verification events remain.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.tutor_verification_provider_events
        WHERE provider = 'certn'
           OR verification_id IN (
               SELECT id FROM certn_removal_ids
           )
    ) THEN
        RAISE EXCEPTION 'Certn provider events remain.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE contype = 'c'
          AND conrelid IN (
              'public.tutor_verifications'::regclass,
              'public.background_verification_simulations'::regclass
          )
          AND pg_get_constraintdef(oid) ILIKE '%certn%'
    ) THEN
        RAISE EXCEPTION 'Certn constraints remain.';
    END IF;
END;
$$;

COMMIT;

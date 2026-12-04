-- Allow confirmed unsuccessful Didit session attempts to close safely.

ALTER TABLE public.tutor_verifications
    DROP CONSTRAINT tutor_verifications_creation_state_check,
    DROP CONSTRAINT tutor_verifications_review_check;

ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_creation_state_check
    CHECK (
        (
            provider = 'manual'
            AND provider_attempt_id IS NULL
            AND provider_creation_state IS NULL
        )
        OR (
            provider = 'didit'
            AND provider_attempt_id IS NOT NULL
            AND provider_creation_state IS NOT NULL
            AND (
                (
                    provider_creation_state IN (
                        'reserved',
                        'requesting',
                        'uncertain'
                    )
                    AND provider_session_id IS NULL
                    AND status = 'pending'
                )
                OR (
                    provider_creation_state = 'associated'
                    AND provider_session_id IS NOT NULL
                )
                OR (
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
    ),
    ADD CONSTRAINT tutor_verifications_review_check
    CHECK (
        (
            status = 'pending'
            AND reviewed_at IS NULL
            AND reviewed_by IS NULL
        )
        OR (
            status <> 'pending'
            AND reviewed_at IS NOT NULL
            AND (
                reviewed_by IS NOT NULL
                OR (
                    provider = 'didit'
                    AND provider_session_id IS NOT NULL
                )
                OR (
                    provider = 'didit'
                    AND provider_creation_state = 'failed'
                    AND status = 'requires_resubmission'
                )
            )
        )
    );

COMMENT ON COLUMN public.tutor_verifications.provider_creation_state IS
    'Tracks reserved, requesting, uncertain, associated and failed session creation states.';

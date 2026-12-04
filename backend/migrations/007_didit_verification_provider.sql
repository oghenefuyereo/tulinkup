-- TuLinkUp Didit identity verification integration.
-- Apply inside a database transaction.
-- Preserve existing verification infrastructure and migration history.

-- Prevent concurrent verification writes during migration.
LOCK TABLE
    public.tutor_verifications,
    public.tutor_verification_documents,
    public.tutor_verification_events,
    public.tutor_verification_provider_events
IN ACCESS EXCLUSIVE MODE;

-- Stop if verification records exist.
-- Never silently delete or convert historical provider records.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.tutor_verifications
    ) OR EXISTS (
        SELECT 1 FROM public.tutor_verification_documents
    ) OR EXISTS (
        SELECT 1 FROM public.tutor_verification_events
    ) OR EXISTS (
        SELECT 1 FROM public.tutor_verification_provider_events
    ) THEN
        RAISE EXCEPTION
            'Verification tables must be empty before provider replacement.';
    END IF;
END
$$;

-- Remove previous provider-specific constraints.
ALTER TABLE public.tutor_verifications
    DROP CONSTRAINT tutor_verifications_provider_check,
    DROP CONSTRAINT tutor_verifications_provider_type_check,
    DROP CONSTRAINT tutor_verifications_provider_session_check,
    DROP CONSTRAINT tutor_verifications_review_check,
    DROP CONSTRAINT tutor_verifications_verified_at_check;

-- Support manual and Didit identity verification.
ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_provider_check
        CHECK (provider IN ('manual', 'didit')),

    ADD CONSTRAINT tutor_verifications_provider_type_check
        CHECK (
            provider <> 'didit'
            OR verification_type = 'identity'
        ),

    ADD CONSTRAINT tutor_verifications_provider_session_check
        CHECK (
            (
                provider = 'manual'
                AND provider_session_id IS NULL
                AND provider_status IS NULL
                AND provider_failure_code IS NULL
            )
            OR (
                provider = 'didit'
                AND (
                    (
                        provider_session_id IS NULL
                        AND provider_status IS NULL
                    )
                    OR (
                        provider_session_id IS NOT NULL
                        AND provider_session_id ~
                            '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                        AND provider_status IS NOT NULL
                    )
                )
            )
        ),

    -- Didit V3 status strings are case-sensitive.
    ADD CONSTRAINT tutor_verifications_provider_status_check
        CHECK (
            provider_status IS NULL
            OR (
                provider = 'didit'
                AND provider_status IN (
                    'Not Started',
                    'In Progress',
                    'Awaiting User',
                    'In Review',
                    'Approved',
                    'Declined',
                    'Resubmitted',
                    'Abandoned',
                    'Expired',
                    'Kyc Expired'
                )
            )
        ),

    -- Allow authenticated provider decisions without
    -- requiring a human administrator as reviewer.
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
                )
            )
        ),

    -- A Didit record cannot be verified unless the
    -- provider has approved the associated session.
    ADD CONSTRAINT tutor_verifications_verified_at_check
        CHECK (
            status <> 'verified'
            OR (
                verified_at IS NOT NULL
                AND expires_at IS NOT NULL
                AND expires_at > verified_at
                AND (
                    provider <> 'didit'
                    OR (
                        provider_session_id IS NOT NULL
                        AND provider_status
                            IS NOT DISTINCT FROM 'Approved'
                    )
                )
            )
        );

-- Replace provider webhook constraints.
ALTER TABLE public.tutor_verification_provider_events
    DROP CONSTRAINT verification_provider_events_provider_check,
    DROP CONSTRAINT verification_provider_events_id_check,
    DROP CONSTRAINT verification_provider_events_type_check;

ALTER TABLE public.tutor_verification_provider_events
    ADD CONSTRAINT verification_provider_events_provider_check
        CHECK (provider = 'didit'),

    ADD CONSTRAINT verification_provider_events_id_check
        CHECK (
            provider_event_id ~
                '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ),

    ADD CONSTRAINT verification_provider_events_type_check
        CHECK (
            event_type IN (
                'status.updated',
                'data.updated'
            )
        );

-- Existing RLS policies, permissions, foreign keys,
-- unique indexes and audit records remain unchanged.

COMMENT ON COLUMN public.tutor_verifications.provider_session_id IS
    'External Didit session UUID. Never store identity documents here.';

COMMENT ON COLUMN public.tutor_verifications.provider_status IS
    'Case-sensitive Didit V3 verification session status.';

COMMENT ON TABLE public.tutor_verification_provider_events IS
    'Append-only records of processed Didit verification events.';

-- Track external session creation independently of verification status.
ALTER TABLE public.tutor_verifications
    ADD COLUMN provider_attempt_id UUID,
    ADD COLUMN provider_creation_state VARCHAR(20);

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
            )
        )
    );

CREATE UNIQUE INDEX tutor_verifications_provider_attempt_idx
ON public.tutor_verifications (provider_attempt_id)
WHERE provider_attempt_id IS NOT NULL;

GRANT UPDATE (provider_creation_state)
ON public.tutor_verifications
TO tulinkup_backend;

COMMENT ON COLUMN public.tutor_verifications.provider_attempt_id IS
    'Immutable internal UUID used to correlate provider session creation.';

COMMENT ON COLUMN public.tutor_verifications.provider_creation_state IS
    'Tracks reservation, external request, uncertain outcome and session association.';

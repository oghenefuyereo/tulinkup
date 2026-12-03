-- TuLinkUp third-party verification provider integration.
-- Apply this migration inside a database transaction.
-- Existing verification records default to test mode.

ALTER TABLE public.tutor_verifications
    ADD COLUMN provider VARCHAR(30)
        NOT NULL DEFAULT 'manual',

    ADD COLUMN environment VARCHAR(10)
        NOT NULL DEFAULT 'test',

    ADD COLUMN provider_session_id VARCHAR(255),

    ADD COLUMN provider_status VARCHAR(50),

    ADD COLUMN provider_failure_code VARCHAR(100),

    ADD COLUMN verified_at TIMESTAMPTZ;

-- Restrict supported verification providers.
ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_provider_check
        CHECK (
            provider IN (
                'manual',
                'stripe_identity'
            )
        ),

    ADD CONSTRAINT tutor_verifications_environment_check
        CHECK (
            environment IN ('test', 'live')
        ),

    ADD CONSTRAINT tutor_verifications_provider_type_check
        CHECK (
            provider <> 'stripe_identity'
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
                provider = 'stripe_identity'
                AND (
                    provider_session_id IS NULL
                    OR provider_session_id ~ '^vs_[A-Za-z0-9]+$'
                )
            )
        );

-- Preserve timestamps for any existing verified records.
UPDATE public.tutor_verifications
SET verified_at = reviewed_at
WHERE status = 'verified';

-- Allow automated provider decisions without a human reviewer.
ALTER TABLE public.tutor_verifications
    DROP CONSTRAINT tutor_verifications_review_check;

ALTER TABLE public.tutor_verifications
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
                        provider = 'stripe_identity'
                        AND provider_session_id IS NOT NULL
                    )
                )
            )
        ),

    ADD CONSTRAINT tutor_verifications_verified_at_check
        CHECK (
            status <> 'verified'
            OR (
                verified_at IS NOT NULL
                AND expires_at IS NOT NULL
                AND expires_at > verified_at
                AND (
                    provider <> 'stripe_identity'
                    OR (
                        provider_session_id IS NOT NULL
                        AND provider_status IS NOT DISTINCT FROM 'verified'
                    )
                )
            )
        );

-- Separate current test and live verification submissions.
DROP INDEX public.tutor_verifications_current_idx;

CREATE UNIQUE INDEX tutor_verifications_current_idx
ON public.tutor_verifications (
    tutor_user_id,
    verification_type,
    environment
)
WHERE status IN (
    'pending',
    'under_review',
    'verified'
);

-- Prevent one external session from being assigned twice.
CREATE UNIQUE INDEX tutor_verifications_provider_session_idx
ON public.tutor_verifications (
    provider,
    environment,
    provider_session_id
)
WHERE provider_session_id IS NOT NULL;

-- Support environment-safe provider event references.
ALTER TABLE public.tutor_verifications
    ADD CONSTRAINT tutor_verifications_provider_reference_key
        UNIQUE (
            id,
            provider,
            environment
        );

-- Store processed provider events without raw webhook payloads.
CREATE TABLE public.tutor_verification_provider_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    verification_id BIGINT NOT NULL,

    provider VARCHAR(30) NOT NULL,

    environment VARCHAR(10) NOT NULL,

    provider_event_id VARCHAR(255) NOT NULL,

    event_type VARCHAR(100) NOT NULL,

    provider_created_at TIMESTAMPTZ NOT NULL,

    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT verification_provider_events_reference_fk
        FOREIGN KEY (
            verification_id,
            provider,
            environment
        )
        REFERENCES public.tutor_verifications (
            id,
            provider,
            environment
        )
        ON DELETE RESTRICT,

    CONSTRAINT verification_provider_events_provider_check
        CHECK (provider = 'stripe_identity'),

    CONSTRAINT verification_provider_events_environment_check
        CHECK (environment IN ('test', 'live')),

    CONSTRAINT verification_provider_events_id_check
        CHECK (
            provider_event_id ~ '^evt_[A-Za-z0-9]+$'
        ),

    CONSTRAINT verification_provider_events_type_check
        CHECK (
            event_type ~ '^identity[.]verification_session[.][a-z_]+$'
        ),

    CONSTRAINT verification_provider_events_unique
        UNIQUE (
            provider,
            environment,
            provider_event_id
        ),

    CONSTRAINT verification_provider_events_reference_key
        UNIQUE (
            id,
            verification_id
        )
);

CREATE INDEX verification_provider_events_history_idx
ON public.tutor_verification_provider_events (
    verification_id,
    processed_at DESC
);

-- Associate automated audit activity with a provider event.
ALTER TABLE public.tutor_verification_events
    ADD COLUMN provider_event_record_id BIGINT,

    ADD CONSTRAINT verification_events_provider_event_fk
        FOREIGN KEY (
            provider_event_record_id,
            verification_id
        )
        REFERENCES public.tutor_verification_provider_events (
            id,
            verification_id
        )
        ON DELETE RESTRICT;

ALTER TABLE public.tutor_verification_events
    DROP CONSTRAINT tutor_verification_events_actor_check;

ALTER TABLE public.tutor_verification_events
    ADD CONSTRAINT tutor_verification_events_actor_check
        CHECK (
            (
                provider_event_record_id IS NOT NULL
                AND actor_user_id IS NULL
            )
            OR (
                provider_event_record_id IS NULL
                AND (
                    actor_user_id IS NOT NULL
                    OR event_type IN (
                        'expired',
                        'document_deleted'
                    )
                )
            )
        );

-- Protect provider events from direct client access.
ALTER TABLE public.tutor_verification_provider_events
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.tutor_verification_provider_events
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

-- Provider events remain append-only.
GRANT SELECT, INSERT
ON TABLE public.tutor_verification_provider_events
TO tulinkup_backend;

CREATE POLICY verification_provider_events_backend_select
ON public.tutor_verification_provider_events
FOR SELECT
TO tulinkup_backend
USING (true);

CREATE POLICY verification_provider_events_backend_insert
ON public.tutor_verification_provider_events
FOR INSERT
TO tulinkup_backend
WITH CHECK (true);

REVOKE ALL ON SEQUENCE
    public.tutor_verification_provider_events_id_seq
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT USAGE ON SEQUENCE
    public.tutor_verification_provider_events_id_seq
TO tulinkup_backend;

-- Allow only necessary provider state updates.
GRANT UPDATE (
    provider_session_id,
    provider_status,
    provider_failure_code,
    verified_at
)
ON TABLE public.tutor_verifications
TO tulinkup_backend;

COMMENT ON TABLE public.tutor_verification_provider_events IS
    'Append-only records of processed verification provider events.';

COMMENT ON COLUMN public.tutor_verifications.environment IS
    'Separates test verification results from live verification results.';

COMMENT ON COLUMN public.tutor_verifications.provider_session_id IS
    'External verification session reference, not an identity document.';

COMMENT ON COLUMN public.tutor_verifications.provider_failure_code IS
    'Sanitized provider failure code. Never store raw error payloads.';

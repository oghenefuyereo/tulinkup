-- TuLinkUp durable Didit webhook processing queue.
-- Apply inside a database transaction.
-- Store authenticated event metadata only.

CREATE TABLE public.didit_webhook_queue (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    environment VARCHAR(10) NOT NULL,

    provider_event_id UUID NOT NULL,

    session_id UUID NOT NULL,

    application_id UUID NOT NULL,

    workflow_id UUID NOT NULL,

    workflow_version INTEGER NOT NULL,

    tutor_user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    attempt_id UUID NOT NULL,

    event_type VARCHAR(30) NOT NULL,

    provider_status VARCHAR(50) NOT NULL,

    provider_created_at TIMESTAMPTZ NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'pending',

    attempt_count INTEGER NOT NULL DEFAULT 0,

    available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    lease_token UUID,

    lease_expires_at TIMESTAMPTZ,

    last_error_code VARCHAR(50),

    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    completed_at TIMESTAMPTZ,

    CONSTRAINT didit_queue_event_unique
        UNIQUE (environment, provider_event_id),

    CONSTRAINT didit_queue_environment_check
        CHECK (environment IN ('test', 'live')),

    CONSTRAINT didit_queue_workflow_version_check
        CHECK (workflow_version > 0),

    CONSTRAINT didit_queue_event_type_check
        CHECK (
            event_type IN (
                'status.updated',
                'data.updated'
            )
        ),

    CONSTRAINT didit_queue_provider_status_check
        CHECK (
            provider_status IN (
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
        ),

    CONSTRAINT didit_queue_status_check
        CHECK (
            status IN (
                'pending',
                'processing',
                'completed',
                'failed'
            )
        ),

    CONSTRAINT didit_queue_attempt_count_check
        CHECK (attempt_count BETWEEN 0 AND 10),

    CONSTRAINT didit_queue_pending_attempt_check
        CHECK (
            status <> 'pending'
            OR attempt_count < 10
        ),

    CONSTRAINT didit_queue_processing_attempt_check
        CHECK (
            status <> 'processing'
            OR attempt_count > 0
        ),

    CONSTRAINT didit_queue_lease_check
        CHECK (
            (
                status = 'processing'
                AND lease_token IS NOT NULL
                AND lease_expires_at IS NOT NULL
            )
            OR (
                status <> 'processing'
                AND lease_token IS NULL
                AND lease_expires_at IS NULL
            )
        ),

    CONSTRAINT didit_queue_completion_check
        CHECK (
            (
                status IN ('completed', 'failed')
                AND completed_at IS NOT NULL
            )
            OR (
                status IN ('pending', 'processing')
                AND completed_at IS NULL
            )
        ),

    CONSTRAINT didit_queue_error_code_check
        CHECK (
            last_error_code IS NULL
            OR last_error_code IN (
                'provider_unavailable',
                'database_unavailable',
                'reconciliation_retry',
                'association_pending',
                'verification_unavailable',
                'lease_expired',
                'processing_failed'
            )
        ),

    CONSTRAINT didit_queue_failed_error_check
        CHECK (
            status <> 'failed'
            OR last_error_code IS NOT NULL
        )
);

-- Efficient retrieval of pending work.
CREATE INDEX didit_queue_pending_idx
ON public.didit_webhook_queue (
    environment,
    available_at,
    id
)
WHERE status = 'pending';

-- Recover abandoned processing leases.
CREATE INDEX didit_queue_expired_lease_idx
ON public.didit_webhook_queue (
    environment,
    lease_expires_at,
    id
)
WHERE status = 'processing';

-- Support restricted operational review.
CREATE INDEX didit_queue_failed_idx
ON public.didit_webhook_queue (
    environment,
    completed_at DESC
)
WHERE status = 'failed';

-- Prevent direct client access.
ALTER TABLE public.didit_webhook_queue
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.didit_webhook_queue
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT SELECT ON TABLE public.didit_webhook_queue
TO tulinkup_backend;

-- Allow insertion of authenticated event metadata only.
GRANT INSERT (
    environment,
    provider_event_id,
    session_id,
    application_id,
    workflow_id,
    workflow_version,
    tutor_user_id,
    attempt_id,
    event_type,
    provider_status,
    provider_created_at
)
ON public.didit_webhook_queue
TO tulinkup_backend;

-- Event identity and metadata remain immutable.
GRANT UPDATE (
    status,
    attempt_count,
    available_at,
    lease_token,
    lease_expires_at,
    last_error_code,
    updated_at,
    completed_at
)
ON public.didit_webhook_queue
TO tulinkup_backend;

CREATE POLICY didit_queue_backend_select
ON public.didit_webhook_queue
FOR SELECT
TO tulinkup_backend
USING (true);

CREATE POLICY didit_queue_backend_insert
ON public.didit_webhook_queue
FOR INSERT
TO tulinkup_backend
WITH CHECK (
    status = 'pending'
    AND attempt_count = 0
    AND lease_token IS NULL
    AND lease_expires_at IS NULL
    AND completed_at IS NULL
    AND last_error_code IS NULL
);

CREATE POLICY didit_queue_backend_update
ON public.didit_webhook_queue
FOR UPDATE
TO tulinkup_backend
USING (true)
WITH CHECK (true);

REVOKE ALL ON SEQUENCE
    public.didit_webhook_queue_id_seq
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT USAGE ON SEQUENCE
    public.didit_webhook_queue_id_seq
TO tulinkup_backend;

COMMENT ON TABLE public.didit_webhook_queue IS
    'Durable authenticated Didit event queue without raw webhook payloads.';

COMMENT ON COLUMN public.didit_webhook_queue.lease_token IS
    'Unique worker claim token used to prevent stale worker updates.';

COMMENT ON COLUMN public.didit_webhook_queue.last_error_code IS
    'Sanitized operational error code. Never store raw provider errors.';

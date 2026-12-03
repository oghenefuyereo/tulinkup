-- TuLinkUp tutor identity and background verification.
-- Keep verification records separate from tutor profile approval.
-- Apply this migration inside a database transaction.

-- Store each verification submission and its review status.
CREATE TABLE public.tutor_verifications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    tutor_user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    verification_type VARCHAR(30) NOT NULL,

    status VARCHAR(30) NOT NULL DEFAULT 'pending',

    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    reviewed_at TIMESTAMPTZ,

    reviewed_by BIGINT
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    expires_at TIMESTAMPTZ,

    CONSTRAINT tutor_verifications_type_check
        CHECK (
            verification_type IN (
                'identity',
                'background'
            )
        ),

    CONSTRAINT tutor_verifications_status_check
        CHECK (
            status IN (
                'pending',
                'under_review',
                'verified',
                'rejected',
                'requires_resubmission',
                'expired',
                'revoked'
            )
        ),

    CONSTRAINT tutor_verifications_review_check
        CHECK (
            (
                status = 'pending'
                AND reviewed_at IS NULL
                AND reviewed_by IS NULL
            )
            OR (
                status <> 'pending'
                AND reviewed_at IS NOT NULL
                AND reviewed_by IS NOT NULL
            )
        ),

    CONSTRAINT tutor_verifications_expiry_check
        CHECK (
            expires_at IS NULL
            OR expires_at > submitted_at
        ),

    CONSTRAINT tutor_verifications_verified_expiry_check
        CHECK (
            status <> 'verified'
            OR expires_at IS NOT NULL
        ),

    CONSTRAINT tutor_verifications_reviewer_check
        CHECK (
            reviewed_by IS NULL
            OR reviewed_by <> tutor_user_id
        )
);

-- Prevent multiple current submissions of the same type.
CREATE UNIQUE INDEX tutor_verifications_current_idx
ON public.tutor_verifications (
    tutor_user_id,
    verification_type
)
WHERE status IN (
    'pending',
    'under_review',
    'verified'
);

-- Help tutors retrieve their verification history.
CREATE INDEX tutor_verifications_tutor_idx
ON public.tutor_verifications (
    tutor_user_id,
    submitted_at DESC
);

-- Help administrators find submissions waiting for review.
CREATE INDEX tutor_verifications_status_idx
ON public.tutor_verifications (
    status,
    submitted_at
);

-- Help the application find verification records that have expired.
CREATE INDEX tutor_verifications_expiry_idx
ON public.tutor_verifications (expires_at)
WHERE status = 'verified';


-- Store private references to verification documents.
CREATE TABLE public.tutor_verification_documents (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    verification_id BIGINT NOT NULL
        REFERENCES public.tutor_verifications(id)
        ON DELETE RESTRICT,

    document_type VARCHAR(40) NOT NULL,

    storage_path TEXT NOT NULL UNIQUE,

    mime_type VARCHAR(50) NOT NULL,

    file_size BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    deleted_at TIMESTAMPTZ,

    CONSTRAINT tutor_verification_documents_type_check
        CHECK (
            document_type IN (
                'government_id',
                'passport',
                'drivers_license',
                'background_check',
                'supporting_document'
            )
        ),

    CONSTRAINT tutor_verification_documents_mime_check
        CHECK (
            mime_type IN (
                'image/jpeg',
                'image/png',
                'image/webp',
                'application/pdf'
            )
        ),

    CONSTRAINT tutor_verification_documents_size_check
        CHECK (
            file_size BETWEEN 1 AND 4194304
        ),

    CONSTRAINT tutor_verification_documents_path_check
        CHECK (
            storage_path ~ (
                '^' || verification_id::text ||
                '/[a-f0-9]{8}-[a-f0-9]{4}-' ||
                '[a-f0-9]{4}-[a-f0-9]{4}-' ||
                '[a-f0-9]{12}[.](jpg|png|webp|pdf)$'
            )
        ),

    CONSTRAINT tutor_verification_documents_deleted_check
        CHECK (
            deleted_at IS NULL
            OR deleted_at >= created_at
        )
);

CREATE INDEX tutor_verification_documents_submission_idx
ON public.tutor_verification_documents (
    verification_id
);


-- Keep a history of verification activity and administrator decisions.
CREATE TABLE public.tutor_verification_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    verification_id BIGINT NOT NULL
        REFERENCES public.tutor_verifications(id)
        ON DELETE RESTRICT,

    actor_user_id BIGINT
        REFERENCES public.users(id)
        ON DELETE RESTRICT,

    event_type VARCHAR(40) NOT NULL,

    previous_status VARCHAR(30),

    new_status VARCHAR(30),

    reason_code VARCHAR(50),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT tutor_verification_events_type_check
        CHECK (
            event_type IN (
                'submitted',
                'document_uploaded',
                'document_accessed',
                'document_deleted',
                'review_started',
                'verified',
                'rejected',
                'resubmission_requested',
                'expired',
                'revoked'
            )
        ),

    CONSTRAINT tutor_verification_events_previous_check
        CHECK (
            previous_status IS NULL
            OR previous_status IN (
                'pending',
                'under_review',
                'verified',
                'rejected',
                'requires_resubmission',
                'expired',
                'revoked'
            )
        ),

    CONSTRAINT tutor_verification_events_new_check
        CHECK (
            new_status IS NULL
            OR new_status IN (
                'pending',
                'under_review',
                'verified',
                'rejected',
                'requires_resubmission',
                'expired',
                'revoked'
            )
        ),

    CONSTRAINT tutor_verification_events_reason_check
        CHECK (
            reason_code IS NULL
            OR reason_code IN (
                'documents_accepted',
                'invalid_document',
                'unreadable_document',
                'document_expired',
                'identity_mismatch',
                'additional_information_required',
                'background_check_unconfirmed',
                'verification_expired',
                'verification_revoked',
                'retention_cleanup'
            )
        ),

    CONSTRAINT tutor_verification_events_actor_check
        CHECK (
            actor_user_id IS NOT NULL
            OR event_type IN (
                'expired',
                'document_deleted'
            )
        )
);

CREATE INDEX tutor_verification_events_history_idx
ON public.tutor_verification_events (
    verification_id,
    created_at DESC,
    id DESC
);


-- Enable row-level security on all verification tables.
ALTER TABLE public.tutor_verifications
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.tutor_verification_documents
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.tutor_verification_events
    ENABLE ROW LEVEL SECURITY;


-- Remove direct access from public and client-facing database roles.
REVOKE ALL ON TABLE
    public.tutor_verifications,
    public.tutor_verification_documents,
    public.tutor_verification_events
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;


-- Give the application role only the permissions it needs.
GRANT SELECT, INSERT
ON TABLE public.tutor_verifications
TO tulinkup_backend;

GRANT UPDATE (
    status,
    updated_at,
    reviewed_at,
    reviewed_by,
    expires_at
)
ON TABLE public.tutor_verifications
TO tulinkup_backend;

GRANT SELECT, INSERT
ON TABLE public.tutor_verification_documents
TO tulinkup_backend;

GRANT UPDATE (deleted_at)
ON TABLE public.tutor_verification_documents
TO tulinkup_backend;

-- Verification events are append-only for the application role.
GRANT SELECT, INSERT
ON TABLE public.tutor_verification_events
TO tulinkup_backend;


-- Allow the backend to read verification records.
CREATE POLICY tutor_verifications_backend_select
ON public.tutor_verifications
FOR SELECT
TO tulinkup_backend
USING (true);

-- Only active tutor accounts can have new verification submissions.
CREATE POLICY tutor_verifications_backend_insert
ON public.tutor_verifications
FOR INSERT
TO tulinkup_backend
WITH CHECK (
    status = 'pending'
    AND EXISTS (
        SELECT 1
        FROM public.users AS u
        WHERE u.id = tutor_verifications.tutor_user_id
          AND u.role = 'tutor'
          AND u.account_status = 'active'
    )
);

CREATE POLICY tutor_verifications_backend_update
ON public.tutor_verifications
FOR UPDATE
TO tulinkup_backend
USING (true)
WITH CHECK (true);


-- Allow authorized backend services to manage document references.
CREATE POLICY tutor_verification_documents_backend_select
ON public.tutor_verification_documents
FOR SELECT
TO tulinkup_backend
USING (true);

CREATE POLICY tutor_verification_documents_backend_insert
ON public.tutor_verification_documents
FOR INSERT
TO tulinkup_backend
WITH CHECK (true);

CREATE POLICY tutor_verification_documents_backend_update
ON public.tutor_verification_documents
FOR UPDATE
TO tulinkup_backend
USING (true)
WITH CHECK (true);


-- Allow the backend to read and append verification events.
CREATE POLICY tutor_verification_events_backend_select
ON public.tutor_verification_events
FOR SELECT
TO tulinkup_backend
USING (true);

CREATE POLICY tutor_verification_events_backend_insert
ON public.tutor_verification_events
FOR INSERT
TO tulinkup_backend
WITH CHECK (true);


-- Restrict access to the identity sequences.
REVOKE ALL ON SEQUENCE
    public.tutor_verifications_id_seq,
    public.tutor_verification_documents_id_seq,
    public.tutor_verification_events_id_seq
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT USAGE ON SEQUENCE
    public.tutor_verifications_id_seq,
    public.tutor_verification_documents_id_seq,
    public.tutor_verification_events_id_seq
TO tulinkup_backend;


-- Explain the purpose of the new tables.
COMMENT ON TABLE public.tutor_verifications IS
    'Private tutor identity and background verification submissions.';

COMMENT ON TABLE public.tutor_verification_documents IS
    'Private storage references for tutor verification documents.';

COMMENT ON TABLE public.tutor_verification_events IS
    'Append-only application history of verification activity.';

COMMENT ON COLUMN public.tutor_verification_documents.storage_path IS
    'Private storage object path, never a public document URL.';

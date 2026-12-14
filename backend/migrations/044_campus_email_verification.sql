BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.campus_email_challenges (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    challenge_id UUID NOT NULL UNIQUE,

    institution_id BIGINT NOT NULL
        REFERENCES public.campus_institutions(id),

    program_id BIGINT,

    affiliation_type VARCHAR(20) NOT NULL
        CHECK (affiliation_type IN ('student', 'alumni')),

    email_digest VARCHAR(64) NOT NULL
        CHECK (email_digest ~ '^[a-f0-9]{64}$'),

    email_domain VARCHAR(253) NOT NULL,

    code_digest VARCHAR(64) NOT NULL
        CHECK (code_digest ~ '^[a-f0-9]{64}$'),

    attempts SMALLINT NOT NULL DEFAULT 0
        CHECK (attempts BETWEEN 0 AND 5),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL,

    sent_at TIMESTAMPTZ,

    consumed_at TIMESTAMPTZ,

    invalidated_at TIMESTAMPTZ,

    FOREIGN KEY (institution_id, program_id)
        REFERENCES public.campus_programs(institution_id, id),

    FOREIGN KEY (institution_id, email_domain)
        REFERENCES public.campus_institution_domains(
            institution_id, domain
        ),

    CHECK (
        expires_at > created_at
        AND expires_at <= created_at + INTERVAL '10 minutes'
    ),

    CHECK (
        consumed_at IS NULL OR sent_at IS NOT NULL
    )
);

CREATE INDEX campus_email_challenge_expiry_index
ON public.campus_email_challenges(expires_at);

CREATE TABLE public.campus_email_rate_limits (
    scope VARCHAR(20) NOT NULL
        CHECK (scope IN (
            'account', 'email', 'global'
        )),

    identity_digest VARCHAR(64) NOT NULL
        CHECK (identity_digest ~ '^[a-f0-9]{64}$'),

    window_start TIMESTAMPTZ NOT NULL,

    expires_at TIMESTAMPTZ NOT NULL,

    attempts INTEGER NOT NULL DEFAULT 1
        CHECK (attempts > 0),

    PRIMARY KEY (
        scope,
        identity_digest,
        window_start
    ),

    CHECK (expires_at > window_start)
);

CREATE INDEX campus_email_rate_limit_expiry_index
ON public.campus_email_rate_limits(expires_at);

ALTER TABLE public.campus_email_challenges
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.campus_email_rate_limits
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.campus_email_challenges,
    public.campus_email_rate_limits
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.campus_email_challenges,
    public.campus_email_rate_limits
TO tulinkup_backend;

CREATE POLICY campus_email_challenge_backend_access
ON public.campus_email_challenges
FOR ALL TO tulinkup_backend
USING (TRUE)
WITH CHECK (TRUE);

CREATE POLICY campus_email_limit_backend_access
ON public.campus_email_rate_limits
FOR ALL TO tulinkup_backend
USING (TRUE)
WITH CHECK (TRUE);

COMMENT ON TABLE public.campus_email_challenges IS
    'Private, short-lived institutional email ownership challenges.';

COMMENT ON TABLE public.campus_email_rate_limits IS
    'Backend-only institutional email verification abuse controls.';

COMMIT;

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.campus_institutions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    name VARCHAR(200) NOT NULL
        CHECK (char_length(btrim(name)) >= 2),

    slug VARCHAR(150) NOT NULL UNIQUE
        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),

    country_code VARCHAR(2) NOT NULL
        CHECK (country_code ~ '^[A-Z]{2}$'),

    institution_type VARCHAR(20) NOT NULL
        CHECK (institution_type IN (
            'college', 'university', 'other'
        )),

    enabled BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.campus_institution_domains (
    institution_id BIGINT NOT NULL
        REFERENCES public.campus_institutions(id),

    domain VARCHAR(253) NOT NULL UNIQUE
        CHECK (
            domain = lower(domain)
            AND domain ~ '^[a-z0-9.-]+[.][a-z]{2,63}$'
            AND domain NOT LIKE '%..%'
        ),

    enabled BOOLEAN NOT NULL DEFAULT TRUE,

    PRIMARY KEY (institution_id, domain)
);

CREATE TABLE public.campus_programs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    institution_id BIGINT NOT NULL
        REFERENCES public.campus_institutions(id),

    name VARCHAR(200) NOT NULL
        CHECK (char_length(btrim(name)) >= 2),

    normalized_name TEXT GENERATED ALWAYS AS (
        lower(btrim(name))
    ) STORED,

    enabled BOOLEAN NOT NULL DEFAULT TRUE,

    UNIQUE (institution_id, normalized_name),
    UNIQUE (institution_id, id)
);

CREATE TABLE public.campus_memberships (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    institution_id BIGINT NOT NULL
        REFERENCES public.campus_institutions(id),

    program_id BIGINT,

    affiliation_type VARCHAR(20) NOT NULL
        CHECK (affiliation_type IN ('student', 'alumni')),

    school_email_digest VARCHAR(64) NOT NULL
        CHECK (school_email_digest ~ '^[a-f0-9]{64}$'),

    verified_email_domain VARCHAR(253) NOT NULL,

    verified_at TIMESTAMPTZ NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'left')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    left_at TIMESTAMPTZ,

    PRIMARY KEY (user_id, institution_id),

    FOREIGN KEY (institution_id, program_id)
        REFERENCES public.campus_programs(institution_id, id),

    FOREIGN KEY (institution_id, verified_email_domain)
        REFERENCES public.campus_institution_domains(
            institution_id, domain
        ),

    CHECK (
        (status = 'active' AND left_at IS NULL)
        OR
        (status = 'left' AND left_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX campus_active_school_email_unique
ON public.campus_memberships (school_email_digest)
WHERE status = 'active';

CREATE INDEX campus_membership_discovery_index
ON public.campus_memberships (
    institution_id, program_id, affiliation_type
)
WHERE status = 'active';

ALTER TABLE public.campus_institutions
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.campus_institution_domains
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.campus_programs
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.campus_memberships
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.campus_institutions,
    public.campus_institution_domains,
    public.campus_programs,
    public.campus_memberships
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

REVOKE ALL ON SEQUENCE
    public.campus_institutions_id_seq,
    public.campus_programs_id_seq
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT SELECT ON TABLE
    public.campus_institutions,
    public.campus_institution_domains,
    public.campus_programs
TO tulinkup_backend;

GRANT SELECT, INSERT, UPDATE
ON TABLE public.campus_memberships
TO tulinkup_backend;

CREATE POLICY campus_institutions_backend_read
ON public.campus_institutions
FOR SELECT TO tulinkup_backend
USING (TRUE);

CREATE POLICY campus_domains_backend_read
ON public.campus_institution_domains
FOR SELECT TO tulinkup_backend
USING (TRUE);

CREATE POLICY campus_programs_backend_read
ON public.campus_programs
FOR SELECT TO tulinkup_backend
USING (TRUE);

CREATE POLICY campus_memberships_backend_select
ON public.campus_memberships
FOR SELECT TO tulinkup_backend
USING (
    EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = campus_memberships.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

CREATE POLICY campus_memberships_backend_insert
ON public.campus_memberships
FOR INSERT TO tulinkup_backend
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = campus_memberships.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

CREATE POLICY campus_memberships_backend_update
ON public.campus_memberships
FOR UPDATE TO tulinkup_backend
USING (
    EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = campus_memberships.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = campus_memberships.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

COMMENT ON TABLE public.campus_memberships IS
    'Verified institutional email affiliation, not tutor approval or proof of current enrolment.';

COMMENT ON COLUMN public.campus_memberships.school_email_digest IS
    'Keyed digest used to enforce unique active institutional emails.';

COMMIT;

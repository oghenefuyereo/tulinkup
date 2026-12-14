BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.campus_volunteer_applications (
    application_id UUID PRIMARY KEY,

    user_id BIGINT NOT NULL,

    institution_id BIGINT NOT NULL,

    topic_type VARCHAR(20) NOT NULL
        CHECK (topic_type IN ('course', 'subject')),

    topic_name VARCHAR(200) NOT NULL
        CHECK (
            char_length(btrim(topic_name))
            BETWEEN 2 AND 200
        ),

    normalized_topic_name TEXT GENERATED ALWAYS AS (
        lower(btrim(topic_name))
    ) STORED,

    course_code VARCHAR(50),

    experience_summary TEXT NOT NULL
        CHECK (
            char_length(btrim(experience_summary))
            BETWEEN 20 AND 1000
        ),

    completed_course_confirmed BOOLEAN NOT NULL
        CHECK (completed_course_confirmed = TRUE),

    free_of_charge BOOLEAN NOT NULL
        CHECK (free_of_charge = TRUE),

    guidelines_version VARCHAR(40) NOT NULL,

    guidelines_accepted_at TIMESTAMPTZ
        NOT NULL DEFAULT NOW(),

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'approved',
                'declined',
                'withdrawn',
                'revoked'
            )
        ),

    reviewed_by BIGINT
        REFERENCES public.users(id),

    reviewed_at TIMESTAMPTZ,

    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    withdrawn_at TIMESTAMPTZ,

    CHECK (
        (status = 'withdrawn' AND withdrawn_at IS NOT NULL)
        OR
        (status <> 'withdrawn' AND withdrawn_at IS NULL)
    ),

    FOREIGN KEY (user_id, institution_id)
        REFERENCES public.campus_memberships (
            user_id,
            institution_id
        )
        ON DELETE CASCADE,

    CHECK (
        topic_type = 'course'
        OR course_code IS NULL
    ),

    CHECK (
        (reviewed_by IS NULL AND reviewed_at IS NULL)
        OR
        (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    ),

    CHECK (
        (status = 'pending' AND reviewed_at IS NULL)
        OR
        (
            status IN ('approved', 'declined', 'revoked')
            AND reviewed_at IS NOT NULL
        )
        OR
        status = 'withdrawn'
    )
);

CREATE UNIQUE INDEX campus_volunteer_active_application
ON public.campus_volunteer_applications (
    user_id,
    institution_id,
    normalized_topic_name
)
WHERE status IN ('pending', 'approved');

CREATE INDEX campus_volunteer_user_applications
ON public.campus_volunteer_applications (
    user_id,
    submitted_at DESC
);

CREATE INDEX campus_volunteer_review_queue
ON public.campus_volunteer_applications (
    status,
    submitted_at
);

CREATE INDEX campus_volunteer_institution_directory
ON public.campus_volunteer_applications (
    institution_id,
    normalized_topic_name
)
WHERE status = 'approved';

ALTER TABLE public.campus_volunteer_applications
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.campus_volunteer_applications
    FROM PUBLIC, anon, authenticated, service_role,
         tulinkup_backend;

GRANT SELECT
ON public.campus_volunteer_applications
TO tulinkup_backend;

GRANT INSERT (
    application_id,
    user_id,
    institution_id,
    topic_type,
    topic_name,
    course_code,
    experience_summary,
    completed_course_confirmed,
    free_of_charge,
    guidelines_version
)
ON public.campus_volunteer_applications
TO tulinkup_backend;

CREATE POLICY campus_volunteer_backend_select
ON public.campus_volunteer_applications
FOR SELECT TO tulinkup_backend
USING (TRUE);

CREATE POLICY campus_volunteer_backend_insert
ON public.campus_volunteer_applications
FOR INSERT TO tulinkup_backend
WITH CHECK (
    status = 'pending'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND free_of_charge = TRUE
    AND EXISTS (
        SELECT 1
        FROM public.campus_memberships m
        JOIN public.campus_institutions i
          ON i.id = m.institution_id
        JOIN public.users u
          ON u.id = m.user_id
        WHERE m.user_id =
            campus_volunteer_applications.user_id
          AND m.institution_id =
            campus_volunteer_applications.institution_id
          AND m.status = 'active'
          AND m.affiliation_type = 'student'
          AND u.role = 'student'
          AND u.account_status = 'active'
          AND i.enabled = TRUE
    )
);

COMMENT ON TABLE public.campus_volunteer_applications IS
    'Independent unpaid peer tutor applications. Institutional partnership is not required.';

COMMIT;

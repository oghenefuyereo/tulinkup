BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.campus_volunteer_bookings (
    booking_id UUID PRIMARY KEY,

    student_id BIGINT NOT NULL
        REFERENCES public.users(id),

    volunteer_id BIGINT NOT NULL
        REFERENCES public.users(id),

    institution_id BIGINT NOT NULL
        REFERENCES public.campus_institutions(id),

    application_id UUID NOT NULL
        REFERENCES public.campus_volunteer_applications(application_id),

    topic_name VARCHAR(200) NOT NULL,

    course_code VARCHAR(50),

    starts_at TIMESTAMPTZ NOT NULL,

    ends_at TIMESTAMPTZ NOT NULL,

    duration_minutes INTEGER NOT NULL
        CHECK (duration_minutes IN (30, 60)),

    price_cents INTEGER NOT NULL DEFAULT 0
        CHECK (price_cents = 0),

    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'accepted',
                'declined',
                'cancelled',
                'completed'
            )
        ),

    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    responded_at TIMESTAMPTZ,

    cancelled_at TIMESTAMPTZ,

    cancelled_by BIGINT REFERENCES public.users(id),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (
        student_id > 0
        AND volunteer_id > 0
        AND student_id < 9223372036854775807
        AND volunteer_id < 9223372036854775807
        AND student_id <> volunteer_id
    ),

    CHECK (
        isfinite(starts_at)
        AND isfinite(ends_at)
        AND ends_at > starts_at
        AND EXTRACT(EPOCH FROM ends_at - starts_at)
            = duration_minutes * 60
    ),

    CHECK (
        char_length(btrim(topic_name)) BETWEEN 2 AND 200
    ),

    CHECK (
        (status = 'pending' AND responded_at IS NULL)
        OR
        (
            status IN ('accepted', 'declined', 'completed')
            AND responded_at IS NOT NULL
        )
        OR status = 'cancelled'
    ),

    CHECK (
        (cancelled_at IS NULL) = (cancelled_by IS NULL)
    ),

    CHECK (
        (status = 'cancelled') = (cancelled_at IS NOT NULL)
    ),

    CHECK (
        cancelled_by IS NULL
        OR cancelled_by IN (student_id, volunteer_id)
    ),

    CONSTRAINT campus_volunteer_booking_no_overlap
    EXCLUDE USING gist (
        (
            int8multirange(
                int8range(student_id, student_id, '[]'),
                int8range(volunteer_id, volunteer_id, '[]')
            )
        ) WITH &&,
        (
            tstzrange(starts_at, ends_at, '[)')
        ) WITH &&
    )
    WHERE (status IN ('pending', 'accepted'))
);

CREATE INDEX campus_volunteer_bookings_student
ON public.campus_volunteer_bookings (
    student_id, starts_at DESC
);

CREATE INDEX campus_volunteer_bookings_volunteer
ON public.campus_volunteer_bookings (
    volunteer_id, starts_at DESC
);

CREATE INDEX campus_volunteer_bookings_application
ON public.campus_volunteer_bookings (
    application_id
);

ALTER TABLE public.campus_volunteer_bookings
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL
ON public.campus_volunteer_bookings
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT SELECT
ON public.campus_volunteer_bookings
TO tulinkup_backend;

CREATE POLICY campus_volunteer_bookings_backend_select
ON public.campus_volunteer_bookings
FOR SELECT TO tulinkup_backend
USING (TRUE);

COMMENT ON TABLE public.campus_volunteer_bookings IS
    'Independent free campus tutoring reservations. No Stripe payment or regular tutor booking relationship.';

COMMIT;

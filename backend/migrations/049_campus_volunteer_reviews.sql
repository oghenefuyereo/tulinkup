BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.campus_volunteer_applications
ADD COLUMN decision_reason VARCHAR(40)
CHECK (
    decision_reason IS NULL
    OR decision_reason IN (
        'eligible',
        'insufficient_information',
        'eligibility_not_met',
        'policy_violation',
        'membership_inactive'
    )
);

CREATE TABLE public.campus_volunteer_review_events (
    event_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    application_id UUID NOT NULL,

    actor_id BIGINT NOT NULL,

    actor_type VARCHAR(20) NOT NULL DEFAULT 'administrator'
        CHECK (actor_type IN ('administrator', 'student')),

    previous_status VARCHAR(20) NOT NULL,

    new_status VARCHAR(20) NOT NULL,

    reason_code VARCHAR(40) NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (
        (
            actor_type = 'administrator'
            AND (
                (
                    previous_status = 'pending'
                    AND new_status IN ('approved', 'declined')
                )
                OR
                (
                    previous_status = 'approved'
                    AND new_status = 'revoked'
                )
            )
        )
        OR
        (
            actor_type = 'student'
            AND previous_status IN ('pending', 'approved')
            AND new_status = 'withdrawn'
        )
    ),

    CHECK (
        (new_status = 'approved' AND reason_code = 'eligible')
        OR
        (
            new_status = 'declined'
            AND reason_code IN (
                'insufficient_information',
                'eligibility_not_met',
                'policy_violation'
            )
        )
        OR
        (
            new_status = 'revoked'
            AND reason_code IN (
                'membership_inactive',
                'eligibility_not_met',
                'policy_violation'
            )
        )
        OR
        (
            new_status = 'withdrawn'
            AND reason_code = 'voluntary_withdrawal'
        )
    )
);

CREATE INDEX campus_volunteer_review_history
ON public.campus_volunteer_review_events (
    application_id,
    created_at DESC,
    event_id DESC
);

ALTER TABLE public.campus_volunteer_review_events
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.campus_volunteer_review_events
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

REVOKE ALL
ON SEQUENCE public.campus_volunteer_review_events_event_id_seq
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT SELECT
ON public.campus_volunteer_review_events
TO tulinkup_backend;

CREATE POLICY campus_volunteer_events_backend_select
ON public.campus_volunteer_review_events
FOR SELECT TO tulinkup_backend
USING (TRUE);

GRANT UPDATE (
    status,
    reviewed_by,
    decision_reason
)
ON public.campus_volunteer_applications
TO tulinkup_backend;

CREATE POLICY campus_volunteer_backend_review
ON public.campus_volunteer_applications
FOR UPDATE TO tulinkup_backend
USING (
    status IN ('pending', 'approved')
)
WITH CHECK (
    status IN ('approved', 'declined', 'revoked')
    AND reviewed_by IS NOT NULL
    AND reviewed_at IS NOT NULL
    AND EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = campus_volunteer_applications.reviewed_by
          AND u.role = 'admin'
          AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL
    )
);

CREATE FUNCTION public.record_campus_volunteer_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
    IF NEW.status = 'withdrawn' THEN
        IF OLD.status NOT IN ('pending', 'approved')
           OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
           OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
        THEN
            RAISE EXCEPTION 'Invalid volunteer withdrawal'
                USING ERRCODE = '23514';
        END IF;

        NEW.withdrawn_at := clock_timestamp();
        NEW.updated_at := NEW.withdrawn_at;
        NEW.reviewed_at := OLD.reviewed_at;

        INSERT INTO public.campus_volunteer_review_events (
            application_id,
            actor_id,
            actor_type,
            previous_status,
            new_status,
            reason_code,
            created_at
        )
        VALUES (
            OLD.application_id,
            OLD.user_id,
            'student',
            OLD.status,
            'withdrawn',
            'voluntary_withdrawal',
            NEW.withdrawn_at
        );

        RETURN NEW;
    END IF;

    IF NOT (
        (
            OLD.status = 'pending'
            AND NEW.status IN ('approved', 'declined')
        )
        OR
        (
            OLD.status = 'approved'
            AND NEW.status = 'revoked'
        )
    ) THEN
        RAISE EXCEPTION 'Invalid volunteer approval transition'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.reviewed_by IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.users u
           WHERE u.id = NEW.reviewed_by
             AND u.role = 'admin'
             AND u.account_status = 'active'
             AND u.email_verified_at IS NOT NULL
       )
    THEN
        RAISE EXCEPTION 'Active administrator required'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'approved'
       AND NOT EXISTS (
           SELECT 1
           FROM public.campus_memberships m
           JOIN public.campus_institutions i
             ON i.id = m.institution_id
           JOIN public.users u
             ON u.id = m.user_id
           WHERE m.user_id = NEW.user_id
             AND m.institution_id = NEW.institution_id
             AND m.status = 'active'
             AND m.affiliation_type = 'student'
             AND i.enabled = TRUE
             AND u.role = 'student'
             AND u.account_status = 'active'
       )
    THEN
        RAISE EXCEPTION 'Active verified student membership required'
            USING ERRCODE = '23514';
    END IF;

    NEW.reviewed_at := clock_timestamp();
    NEW.updated_at := NEW.reviewed_at;

    INSERT INTO public.campus_volunteer_review_events (
        application_id,
        actor_id,
        previous_status,
        new_status,
        reason_code,
        created_at
    )
    VALUES (
        OLD.application_id,
        NEW.reviewed_by,
        OLD.status,
        NEW.status,
        NEW.decision_reason,
        NEW.reviewed_at
    );

    RETURN NEW;
END;
$function$;

REVOKE ALL
ON FUNCTION public.record_campus_volunteer_review()
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

CREATE TRIGGER campus_volunteer_review_audit
BEFORE UPDATE OF status, reviewed_by, decision_reason
ON public.campus_volunteer_applications
FOR EACH ROW
EXECUTE FUNCTION public.record_campus_volunteer_review();

COMMENT ON TABLE public.campus_volunteer_review_events IS
    'Append-only volunteer review history. Application UUID and reviewer ID retained for accountability.';

CREATE FUNCTION public.withdraw_campus_volunteer_application(
    p_user_id BIGINT,
    p_application_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
    affected INTEGER;
BEGIN
    IF p_user_id IS NULL
       OR p_user_id <= 0
       OR p_application_id IS NULL
    THEN
        RETURN FALSE;
    END IF;

    PERFORM 1
    FROM public.users
    WHERE id = p_user_id
      AND role = 'student'
      AND account_status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    UPDATE public.campus_volunteer_applications
    SET status = 'withdrawn'
    WHERE application_id = p_application_id
      AND user_id = p_user_id
      AND status IN ('pending', 'approved');

    GET DIAGNOSTICS affected = ROW_COUNT;

    RETURN affected = 1;
END;
$function$;

REVOKE ALL
ON FUNCTION public.withdraw_campus_volunteer_application(BIGINT, UUID)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.withdraw_campus_volunteer_application(BIGINT, UUID)
TO tulinkup_backend;

COMMIT;

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION public.valid_campus_volunteer_windows(
    p_windows JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
DECLARE
    item JSONB;
    day_number INTEGER;
    starts INTEGER;
    ends INTEGER;
BEGIN
    IF p_windows IS NULL
       OR jsonb_typeof(p_windows) <> 'array'
    THEN
        RETURN FALSE;
    END IF;

    IF jsonb_array_length(p_windows) > 70 THEN
        RETURN FALSE;
    END IF;

    FOR item IN
        SELECT value FROM jsonb_array_elements(p_windows)
    LOOP
        IF jsonb_typeof(item) <> 'object' THEN
            RETURN FALSE;
        END IF;

        IF NOT (
            item ?& ARRAY['day', 'startMinute', 'endMinute']
        ) OR (
            item - 'day' - 'startMinute' - 'endMinute'
        ) <> '{}'::JSONB
        THEN
            RETURN FALSE;
        END IF;

        IF jsonb_typeof(item->'day') <> 'number'
           OR jsonb_typeof(item->'startMinute') <> 'number'
           OR jsonb_typeof(item->'endMinute') <> 'number'
           OR item->>'day' !~ '^[1-7]$'
           OR item->>'startMinute' !~ '^[0-9]{1,4}$'
           OR item->>'endMinute' !~ '^[0-9]{1,4}$'
        THEN
            RETURN FALSE;
        END IF;

        day_number := (item->>'day')::INTEGER;
        starts := (item->>'startMinute')::INTEGER;
        ends := (item->>'endMinute')::INTEGER;

        IF day_number NOT BETWEEN 1 AND 7
           OR starts < 0
           OR ends > 1440
           OR ends - starts < 30
           OR starts % 30 <> 0
           OR ends % 30 <> 0
        THEN
            RETURN FALSE;
        END IF;
    END LOOP;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_windows)
            WITH ORDINALITY AS a(value, position)
        CROSS JOIN jsonb_array_elements(p_windows)
            WITH ORDINALITY AS b(value, position)
        WHERE a.position < b.position
          AND (a.value->>'day')::INTEGER =
              (b.value->>'day')::INTEGER
          AND (a.value->>'startMinute')::INTEGER <
              (b.value->>'endMinute')::INTEGER
          AND (b.value->>'startMinute')::INTEGER <
              (a.value->>'endMinute')::INTEGER
    ) THEN
        RETURN FALSE;
    END IF;

    RETURN TRUE;
END;
$function$;

CREATE FUNCTION public.is_campus_volunteer_schedule_eligible(
    p_user_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.campus_volunteer_applications a
        JOIN public.campus_memberships m
          ON m.user_id = a.user_id
         AND m.institution_id = a.institution_id
        JOIN public.campus_institutions i
          ON i.id = a.institution_id
        JOIN public.users u
          ON u.id = a.user_id
        WHERE a.user_id = p_user_id
          AND a.status = 'approved'
          AND a.free_of_charge = TRUE
          AND m.status = 'active'
          AND m.verified_at IS NOT NULL
          AND m.affiliation_type = 'student'
          AND i.enabled = TRUE
          AND u.role = 'student'
          AND u.account_status = 'active'
    );
$function$;

CREATE TABLE public.campus_volunteer_schedules (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    time_zone TEXT NOT NULL
        CHECK (char_length(time_zone) BETWEEN 1 AND 100),

    weekly_windows JSONB NOT NULL DEFAULT '[]'::JSONB
        CHECK (
            public.valid_campus_volunteer_windows(weekly_windows)
        ),

    revision INTEGER NOT NULL DEFAULT 1
        CHECK (revision >= 1),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.campus_volunteer_schedules
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL
ON public.campus_volunteer_schedules
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

REVOKE ALL
ON FUNCTION public.valid_campus_volunteer_windows(JSONB)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

REVOKE ALL
ON FUNCTION public.is_campus_volunteer_schedule_eligible(BIGINT)
FROM PUBLIC, anon, authenticated, service_role,
     tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.valid_campus_volunteer_windows(JSONB)
TO tulinkup_backend;

GRANT EXECUTE
ON FUNCTION public.is_campus_volunteer_schedule_eligible(BIGINT)
TO tulinkup_backend;

GRANT SELECT
ON public.campus_volunteer_schedules
TO tulinkup_backend;

GRANT INSERT (user_id, time_zone, weekly_windows)
ON public.campus_volunteer_schedules
TO tulinkup_backend;

GRANT UPDATE (
    time_zone, weekly_windows, revision, updated_at
)
ON public.campus_volunteer_schedules
TO tulinkup_backend;

CREATE POLICY campus_volunteer_schedules_select
ON public.campus_volunteer_schedules
FOR SELECT TO tulinkup_backend
USING (
    public.is_campus_volunteer_schedule_eligible(user_id)
);

CREATE POLICY campus_volunteer_schedules_insert
ON public.campus_volunteer_schedules
FOR INSERT TO tulinkup_backend
WITH CHECK (
    public.is_campus_volunteer_schedule_eligible(user_id)
);

CREATE POLICY campus_volunteer_schedules_update
ON public.campus_volunteer_schedules
FOR UPDATE TO tulinkup_backend
USING (
    public.is_campus_volunteer_schedule_eligible(user_id)
)
WITH CHECK (
    public.is_campus_volunteer_schedule_eligible(user_id)
);

COMMENT ON TABLE public.campus_volunteer_schedules IS
    'Recurring weekly local availability for approved independent campus volunteers. ISO weekdays 1-7.';

COMMIT;

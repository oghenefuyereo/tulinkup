BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.student_presence_preferences (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id)
        ON DELETE CASCADE,

    share_presence BOOLEAN NOT NULL DEFAULT FALSE,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.student_presence_preferences
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL
    ON TABLE public.student_presence_preferences
    FROM PUBLIC, anon, authenticated, service_role,
         tulinkup_backend;

GRANT SELECT, INSERT, UPDATE
    ON TABLE public.student_presence_preferences
    TO tulinkup_backend;

CREATE POLICY student_presence_backend_select
ON public.student_presence_preferences
FOR SELECT
TO tulinkup_backend
USING (
    EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = student_presence_preferences.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

CREATE POLICY student_presence_backend_insert
ON public.student_presence_preferences
FOR INSERT
TO tulinkup_backend
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = student_presence_preferences.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

CREATE POLICY student_presence_backend_update
ON public.student_presence_preferences
FOR UPDATE
TO tulinkup_backend
USING (
    EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = student_presence_preferences.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = student_presence_preferences.user_id
          AND u.role = 'student'
          AND u.account_status = 'active'
    )
);

COMMENT ON TABLE public.student_presence_preferences IS
    'Private opt-in student presence sharing preferences.';

COMMIT;

-- Synthetic extension for the disposable database only.
ALTER ROLE tulinkup_backend NOINHERIT;
ALTER TABLE public.platform_settings
    ADD COLUMN updated_by bigint,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.bookings ADD COLUMN currency text NOT NULL DEFAULT 'CAD',
    ADD COLUMN status text NOT NULL DEFAULT 'pending';
ALTER TABLE public.group_classes ADD COLUMN currency text NOT NULL DEFAULT 'CAD',
    ADD COLUMN minimum_students integer NOT NULL DEFAULT 1,
    ADD COLUMN status text NOT NULL DEFAULT 'published';
ALTER TABLE public.group_class_enrollments ADD COLUMN currency text NOT NULL DEFAULT 'CAD',
    ADD COLUMN class_id integer NOT NULL DEFAULT 1,
    ADD COLUMN student_id integer NOT NULL DEFAULT 1,
    ADD COLUMN amount_paid_cents integer NOT NULL DEFAULT 0,
    ADD COLUMN enrollment_status text NOT NULL DEFAULT 'confirmed',
    ADD COLUMN payment_status text NOT NULL DEFAULT 'not_required';
ALTER TABLE public.payments ADD COLUMN currency text NOT NULL DEFAULT 'CAD',
    ADD COLUMN payment_status text NOT NULL DEFAULT 'pending';
GRANT SELECT,INSERT,UPDATE ON public.bookings,public.group_classes,public.group_class_enrollments,public.payments TO tulinkup_backend;

-- Minimal administrator transaction and authorization schema for integration
-- testing of the actual service. Synthetic actors only; no live credentials.
CREATE TABLE public.users(id bigint PRIMARY KEY,role text NOT NULL,account_status text NOT NULL,
    email_verified_at timestamptz,session_version integer NOT NULL);
CREATE TABLE public.admin_access(user_id bigint PRIMARY KEY,tier text NOT NULL);
CREATE TABLE public.revoked_auth_sessions(session_digest text PRIMARY KEY);
CREATE TABLE public.admin_mfa_sessions(digest text PRIMARY KEY,user_id bigint,session_version integer,
    expires_at timestamptz,seen_at timestamptz DEFAULT now());
CREATE TABLE public.admin_mfa_step_up(digest text PRIMARY KEY,session_digest text,
    intent_digest text,expires_at timestamptz);
CREATE FUNCTION public.effective_administrator_permissions(bigint) RETURNS text[]
LANGUAGE sql STABLE AS $$ SELECT ARRAY['settings.read']::text[] $$;
CREATE TABLE public.admin_audit_logs(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id bigint NOT NULL,action text NOT NULL,target_type text NOT NULL,target_id bigint NOT NULL,
    previous_values jsonb NOT NULL,new_values jsonb NOT NULL,reason text,metadata jsonb,
    request_id uuid NOT NULL UNIQUE,created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.users,public.admin_access,public.revoked_auth_sessions,public.admin_mfa_sessions TO tulinkup_backend;
-- FOR SHARE on users requires an UPDATE privilege; this is a fixture only.
GRANT UPDATE (id) ON public.users TO tulinkup_backend;
GRANT SELECT,DELETE ON public.admin_mfa_step_up TO tulinkup_backend;
GRANT SELECT,INSERT ON public.admin_audit_logs TO tulinkup_backend;
GRANT USAGE,SELECT ON SEQUENCE public.admin_audit_logs_id_seq TO tulinkup_backend;
INSERT INTO public.users VALUES (7,'admin','active',now(),1),(8,'admin','active',now(),1);
INSERT INTO public.admin_access VALUES (7,'super_admin'),(8,'admin');

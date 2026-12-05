-- Email verification and password recovery. Apply before deploying Step 4B.
BEGIN;
ALTER TABLE public.users
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN session_version integer NOT NULL DEFAULT 0 CHECK (session_version >= 0),
  ADD COLUMN password_reset_at timestamptz;

CREATE TABLE public.account_email_tokens (
  user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 300),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  email text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  PRIMARY KEY (user_id, purpose),
  CHECK (expires_at > requested_at)
);
ALTER TABLE public.account_email_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_tokens
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT, INSERT, UPDATE ON public.account_email_tokens TO tulinkup_backend;
CREATE POLICY account_email_backend_select ON public.account_email_tokens
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY account_email_backend_insert ON public.account_email_tokens
  FOR INSERT TO tulinkup_backend WITH CHECK (true);
CREATE POLICY account_email_backend_update ON public.account_email_tokens
  FOR UPDATE TO tulinkup_backend USING (true) WITH CHECK (true);
COMMIT;

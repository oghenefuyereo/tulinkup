BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.admin_mfa_credentials (
  credential_id text PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  user_handle text NOT NULL,
  public_key bytea NOT NULL,
  signature_count bigint NOT NULL CHECK (signature_count BETWEEN 0 AND 4294967295),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_mfa_credentials_user_idx ON public.admin_mfa_credentials (user_id);

-- Issued only by the separately authenticated database operator. The backend can consume it.
CREATE TABLE public.admin_mfa_approvals (
  user_id bigint PRIMARY KEY REFERENCES public.admin_access(user_id),
  session_version integer NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('enroll', 'recover')),
  approval_reference uuid NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE public.admin_mfa_challenges (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  session_version integer NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('enroll', 'login', 'recover', 'step_up')),
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  rp_origin text NOT NULL,
  options jsonb,
  candidates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(candidates) = 'array' AND jsonb_array_length(candidates) <= 2),
  user_handle text NOT NULL,
  recovery_authorized boolean NOT NULL DEFAULT false,
  session_digest text,
  intent_digest text,
  CHECK ((purpose = 'step_up') = (session_digest IS NOT NULL AND intent_digest IS NOT NULL))
);
CREATE INDEX admin_mfa_challenges_expiry_idx ON public.admin_mfa_challenges (expires_at);
CREATE INDEX admin_mfa_challenges_user_idx ON public.admin_mfa_challenges (user_id);

CREATE TABLE public.admin_mfa_codes (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id)
);
CREATE INDEX admin_mfa_codes_user_idx ON public.admin_mfa_codes (user_id);

CREATE TABLE public.admin_mfa_sessions (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  session_version integer NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX admin_mfa_sessions_expiry_idx ON public.admin_mfa_sessions (expires_at);

CREATE TABLE public.admin_mfa_step_up (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  session_digest text NOT NULL,
  intent_digest text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX admin_mfa_step_up_expiry_idx ON public.admin_mfa_step_up (expires_at);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['admin_mfa_credentials', 'admin_mfa_approvals', 'admin_mfa_challenges',
    'admin_mfa_codes', 'admin_mfa_sessions', 'admin_mfa_step_up'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend', relation);
    EXECUTE format('CREATE POLICY mfa_backend ON public.%I TO tulinkup_backend USING (true) WITH CHECK (true)', relation);
  END LOOP;
END $$;

GRANT SELECT, INSERT, DELETE ON public.admin_mfa_credentials, public.admin_mfa_challenges,
  public.admin_mfa_codes, public.admin_mfa_sessions, public.admin_mfa_step_up TO tulinkup_backend;
GRANT UPDATE (signature_count) ON public.admin_mfa_credentials TO tulinkup_backend;
GRANT UPDATE (attempts, options, candidates, recovery_authorized) ON public.admin_mfa_challenges TO tulinkup_backend;
GRANT UPDATE (seen_at) ON public.admin_mfa_sessions TO tulinkup_backend;
GRANT SELECT, UPDATE (consumed_at) ON public.admin_mfa_approvals TO tulinkup_backend;

ALTER TABLE public.admin_security_events DROP CONSTRAINT admin_security_events_action_check,
  ADD CONSTRAINT admin_security_events_action_check CHECK (action IN ('bootstrap', 'invite', 'revoke_invite', 'accept_invite',
    'permissions_changed', 'suspended', 'reactivated', 'login', 'logout', 'password_reset', 'review_deleted',
    'mfa_enrolled', 'mfa_recovered', 'mfa_codes_regenerated', 'mfa_step_up'));

COMMIT;

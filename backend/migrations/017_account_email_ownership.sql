BEGIN;

CREATE FUNCTION public.account_email_key(address text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT split_part(btrim(address), '@', 1) || '@' ||
    lower(split_part(btrim(address), '@', 2))
$$;

-- Refuse ambiguous identities. Report collisions separately using aggregate counts.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute a
    JOIN pg_collation c ON c.oid = a.attcollation
    WHERE NOT c.collisdeterministic AND (
      (a.attrelid = 'public.users'::regclass AND a.attname = 'email') OR
      (a.attrelid = 'public.oauth_accounts'::regclass AND a.attname IN ('provider', 'provider_user_id'))
    )
  ) THEN
    RAISE EXCEPTION 'Account identity collation must be deterministic';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE octet_length(split_part(btrim(email), '@', 2)) <> length(split_part(btrim(email), '@', 2))
  ) THEN
    RAISE EXCEPTION 'Non-ASCII account email domains require operator IDNA review';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.users
    GROUP BY public.account_email_key(email)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Account email normalization conflicts require operator review';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.users
    GROUP BY lower(TRIM(BOTH FROM email))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Case-insensitive email reservation conflicts require operator review';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.oauth_accounts
    GROUP BY provider, provider_user_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'OAuth identity conflicts require operator review';
  END IF;
END $$;

-- Keep the existing case-insensitive reservation while routing login and
-- recovery by the exact mailbox local part. Never replace the hosted index.
DO $$
BEGIN
  IF to_regclass('public.users_email_normalized_key') IS NULL THEN
    CREATE UNIQUE INDEX users_email_normalized_key
      ON public.users (lower(TRIM(BOTH FROM email)));
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indexrelid = 'public.users_email_normalized_key'::regclass
      AND i.indrelid = 'public.users'::regclass
      AND i.indisunique AND i.indisvalid AND i.indimmediate
      AND i.indpred IS NULL AND i.indnkeyatts = 1
      AND replace(pg_get_expr(i.indexprs, i.indrelid), '(email)::text', 'email')
        IN ('lower(TRIM(BOTH FROM email))', 'lower(btrim(email))')
  ) THEN
    RAISE EXCEPTION 'Existing users_email_normalized_key requires operator review';
  END IF;
END $$;

CREATE UNIQUE INDEX users_account_email_key_idx
  ON public.users (public.account_email_key(email));

-- The hosted provider identity constraint already supplies this guarantee.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = 'public.oauth_accounts'::regclass
      AND i.indisunique AND i.indisvalid AND i.indimmediate
      AND i.indpred IS NULL AND i.indnkeyatts = 2
      AND pg_get_indexdef(i.indexrelid, 1, true) = 'provider'
      AND pg_get_indexdef(i.indexrelid, 2, true) = 'provider_user_id'
  ) THEN
    CREATE UNIQUE INDEX oauth_accounts_provider_identity_idx
      ON public.oauth_accounts (provider, provider_user_id);
  END IF;
END $$;

ALTER TABLE public.account_email_tokens
  ADD COLUMN code_hash text CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN code_expires_at timestamptz,
  ADD COLUMN code_attempts integer NOT NULL DEFAULT 0 CHECK (code_attempts BETWEEN 0 AND 5),
  ADD COLUMN delivery_cipher text,
  ADD COLUMN delivery_attempts integer NOT NULL DEFAULT 0 CHECK (delivery_attempts BETWEEN 0 AND 5),
  ADD COLUMN delivery_after timestamptz;
CREATE INDEX account_email_tokens_delivery_idx
  ON public.account_email_tokens (scope, delivery_after) WHERE delivery_cipher IS NOT NULL;

CREATE TABLE public.account_email_requests (
  scope text NOT NULL,
  identity_hash text NOT NULL CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  address_cipher text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, identity_hash, purpose)
);
CREATE INDEX account_email_requests_pending_idx
  ON public.account_email_requests (scope, requested_at);

CREATE TABLE public.account_email_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX account_email_limits_expiry_idx ON public.account_email_limits (window_start);

-- An operator creates this grant only after independently verifying the admin.
-- The application may read and consume a grant, but cannot create one.
CREATE TABLE public.admin_email_recovery_grants (
  user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  email text NOT NULL,
  proof_hash text NOT NULL CHECK (proof_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

ALTER TABLE public.account_email_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_email_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_email_recovery_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_email_requests, public.account_email_limits, public.admin_email_recovery_grants
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT, INSERT, DELETE ON public.account_email_requests TO tulinkup_backend;
-- SELECT FOR UPDATE requires UPDATE privilege on at least one column.
GRANT UPDATE (requested_at) ON public.account_email_requests TO tulinkup_backend;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_email_limits TO tulinkup_backend;
GRANT SELECT ON public.admin_email_recovery_grants TO tulinkup_backend;
CREATE POLICY account_email_requests_backend ON public.account_email_requests
  FOR ALL TO tulinkup_backend USING (true) WITH CHECK (true);
CREATE POLICY account_email_limits_backend ON public.account_email_limits
  FOR ALL TO tulinkup_backend USING (true) WITH CHECK (true);
CREATE POLICY admin_email_recovery_read ON public.admin_email_recovery_grants
  FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY admin_email_recovery_consume ON public.admin_email_recovery_grants
  FOR UPDATE TO tulinkup_backend USING (true) WITH CHECK (consumed_at IS NOT NULL);
GRANT UPDATE (consumed_at) ON public.admin_email_recovery_grants TO tulinkup_backend;
COMMIT;

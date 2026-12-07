BEGIN;
SET LOCAL lock_timeout = '5s';

-- Keep users.role = 'admin' so existing administrator recovery scopes still apply.
CREATE TABLE public.admin_access (
  user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE RESTRICT,
  tier text NOT NULL CHECK (tier IN ('admin', 'super_admin')),
  permissions text[] NOT NULL DEFAULT '{}' CHECK (
    cardinality(permissions) <= 32 AND array_position(permissions, NULL) IS NULL
    AND (tier = 'admin' OR cardinality(permissions) = 0)
  )
);

CREATE TABLE public.admin_invitations (
  id uuid PRIMARY KEY,
  issuer_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  email text NOT NULL,
  scope text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  tier text NOT NULL CHECK (tier IN ('admin', 'super_admin')),
  permissions text[] NOT NULL CHECK (
    cardinality(permissions) <= 32 AND array_position(permissions, NULL) IS NULL
    AND (tier = 'admin' OR cardinality(permissions) = 0)
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours'),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX admin_invitations_open_email_idx
  ON public.admin_invitations (lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TABLE public.admin_security_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id bigint NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  target_id bigint REFERENCES public.users(id) ON DELETE RESTRICT,
  invitation_id uuid REFERENCES public.admin_invitations(id),
  action text NOT NULL CHECK (action IN ('bootstrap', 'invite', 'revoke_invite', 'accept_invite',
    'permissions_changed', 'suspended', 'reactivated', 'login', 'password_reset', 'review_deleted')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_access, public.admin_invitations, public.admin_security_events
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
REVOKE ALL ON SEQUENCE public.admin_security_events_id_seq
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT SELECT, INSERT ON public.admin_access, public.admin_invitations TO tulinkup_backend;
GRANT UPDATE (permissions) ON public.admin_access TO tulinkup_backend;
GRANT UPDATE (accepted_at, revoked_at) ON public.admin_invitations TO tulinkup_backend;
GRANT SELECT ON public.admin_security_events TO tulinkup_backend;
GRANT INSERT (actor_id, target_id, invitation_id, action) ON public.admin_security_events TO tulinkup_backend;
GRANT USAGE ON SEQUENCE public.admin_security_events_id_seq TO tulinkup_backend;

CREATE POLICY admin_access_read ON public.admin_access FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY admin_access_enroll ON public.admin_access FOR INSERT TO tulinkup_backend
  WITH CHECK (EXISTS (SELECT FROM public.users u
                      WHERE u.id = user_id AND u.role = 'admin' AND u.email_verified_at IS NOT NULL));
CREATE POLICY admin_access_edit ON public.admin_access FOR UPDATE TO tulinkup_backend
  USING (tier = 'admin') WITH CHECK (tier = 'admin');
CREATE POLICY admin_invitation_read ON public.admin_invitations FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY admin_invitation_create ON public.admin_invitations FOR INSERT TO tulinkup_backend WITH CHECK (true);
CREATE POLICY admin_invitation_consume ON public.admin_invitations FOR UPDATE TO tulinkup_backend
  USING (accepted_at IS NULL AND revoked_at IS NULL)
  WITH CHECK (accepted_at IS NOT NULL OR revoked_at IS NOT NULL);
CREATE POLICY admin_security_read ON public.admin_security_events FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY admin_security_append ON public.admin_security_events FOR INSERT TO tulinkup_backend WITH CHECK (true);

COMMIT;

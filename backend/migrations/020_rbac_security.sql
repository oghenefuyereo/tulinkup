BEGIN;
SET LOCAL lock_timeout = '5s';

-- 017 and 019 are required. 018 is independent and may remain deferred.
DO $$
BEGIN
  IF to_regclass('public.admin_access') IS NULL OR to_regclass('public.account_email_limits') IS NULL
    OR to_regprocedure('public.account_email_key(text)') IS NULL THEN
    RAISE EXCEPTION 'RBAC security requires migrations 017 and 019';
  END IF;
END
$$;
CREATE TABLE public.revoked_auth_sessions (
  session_digest text PRIMARY KEY CHECK (session_digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL
);
CREATE INDEX revoked_auth_sessions_expiry ON public.revoked_auth_sessions (expires_at);
ALTER TABLE public.revoked_auth_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.revoked_auth_sessions FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT, INSERT, DELETE ON public.revoked_auth_sessions TO tulinkup_backend;
CREATE POLICY revoked_auth_read ON public.revoked_auth_sessions FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY revoked_auth_insert ON public.revoked_auth_sessions FOR INSERT TO tulinkup_backend
  WITH CHECK (expires_at > statement_timestamp() AND expires_at <= statement_timestamp() + interval '2 hours');
CREATE POLICY revoked_auth_expire ON public.revoked_auth_sessions FOR DELETE TO tulinkup_backend
  USING (expires_at <= statement_timestamp());

ALTER TABLE public.admin_security_events
  DROP CONSTRAINT admin_security_events_action_check,
  ADD CONSTRAINT admin_security_events_action_check CHECK (action IN ('bootstrap', 'invite', 'revoke_invite', 'accept_invite',
    'permissions_changed', 'suspended', 'reactivated', 'login', 'logout', 'password_reset', 'review_deleted')),
  ADD COLUMN previous_permissions text[],
  ADD COLUMN new_permissions text[],
  ADD COLUMN resource_id bigint,
  ADD CONSTRAINT admin_security_event_permission_detail CHECK (
    (previous_permissions IS NULL AND new_permissions IS NULL) OR
    (action = 'permissions_changed' AND previous_permissions IS NOT NULL AND new_permissions IS NOT NULL)
  ),
  ADD CONSTRAINT admin_security_event_resource_detail CHECK (resource_id IS NULL OR action = 'review_deleted');
GRANT INSERT (resource_id) ON public.admin_security_events TO tulinkup_backend;

-- Keep the database catalog and services/adminPermissions.js in sync.
CREATE FUNCTION public.valid_admin_permissions(grants text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT COALESCE(array_ndims(grants), 1) = 1
    AND cardinality(grants) = (SELECT count(DISTINCT value) FROM unnest(grants) AS value)
    AND grants <@ ARRAY['overview.read','users.read','users.status','tutors.approve','audit.read',
      'bookings.read','classes.read','settings.read','reports.read','reports.moderate',
      'verification.read','verification.review','reviews.delete']::text[]
$$;

ALTER TABLE public.admin_access ADD CONSTRAINT admin_access_permissions_catalog
  CHECK (public.valid_admin_permissions(permissions));
ALTER TABLE public.admin_invitations ADD CONSTRAINT admin_invitation_permissions_catalog
  CHECK (public.valid_admin_permissions(permissions));

CREATE FUNCTION public.guard_active_super_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE losing_access boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    IF OLD.role = 'admin' AND OLD.account_status = 'active' AND OLD.email_verified_at IS NOT NULL
      AND (NEW.role IS DISTINCT FROM OLD.role OR NEW.account_status IS DISTINCT FROM OLD.account_status
           OR NEW.email_verified_at IS NULL) THEN
      IF NEW.session_version <= OLD.session_version THEN
        RAISE EXCEPTION 'Administrator revocation must advance the session version' USING ERRCODE = '23514';
      END IF;
      SELECT EXISTS (SELECT FROM public.admin_access WHERE user_id = OLD.id AND tier = 'super_admin')
      INTO losing_access;
    END IF;
  ELSIF OLD.tier = 'super_admin' THEN
    losing_access := true;
  END IF;

  IF losing_access THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'Administrator authority changes require READ COMMITTED' USING ERRCODE = '23514';
    END IF;
    PERFORM pg_advisory_xact_lock(210019);
    IF NOT EXISTS (
      SELECT FROM public.admin_access a JOIN public.users u ON u.id = a.user_id
      WHERE a.tier = 'super_admin' AND u.role = 'admin' AND u.account_status = 'active'
        AND u.email_verified_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'The final active Super Admin must retain access' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER users_guard_active_super_admin AFTER UPDATE OF role, account_status, email_verified_at ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_active_super_admin();
CREATE TRIGGER access_guard_active_super_admin AFTER DELETE OR UPDATE OF tier, user_id ON public.admin_access
  FOR EACH ROW EXECUTE FUNCTION public.guard_active_super_admin();

REVOKE INSERT, UPDATE ON public.admin_access FROM tulinkup_backend;
REVOKE UPDATE (permissions) ON public.admin_access FROM tulinkup_backend;

CREATE FUNCTION public.set_administrator_permissions(
  actor_id bigint, actor_version integer, session_digest text, target_id bigint,
  expected_version integer, new_permissions text[]
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE prior_permissions text[];
BEGIN
  IF actor_id = target_id OR new_permissions IS NULL OR NOT public.valid_admin_permissions(new_permissions) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(210019);
  PERFORM FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = actor_id AND u.role = 'admin' AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL AND u.session_version = actor_version AND a.tier = 'super_admin'
    FOR SHARE OF u;
  IF NOT FOUND OR session_digest IS NULL OR session_digest !~ '^[a-f0-9]{64}$'
      OR EXISTS (SELECT FROM public.revoked_auth_sessions r WHERE r.session_digest = set_administrator_permissions.session_digest)
  THEN RETURN false; END IF;

  SELECT a.permissions INTO prior_permissions FROM public.admin_access a JOIN public.users u ON u.id = a.user_id
    WHERE u.id = target_id AND a.tier = 'admin' AND u.role = 'admin'
      AND u.account_status IN ('active','suspended') AND u.session_version = expected_version
    FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  IF prior_permissions IS NOT DISTINCT FROM new_permissions THEN RETURN true; END IF;
  UPDATE public.admin_access SET permissions = new_permissions WHERE user_id = target_id;
  UPDATE public.users SET session_version = session_version + 1 WHERE id = target_id;
  INSERT INTO public.admin_security_events (action, actor_id, target_id, previous_permissions, new_permissions)
    VALUES ('permissions_changed', actor_id, target_id, prior_permissions, new_permissions);
  RETURN true;
END
$$;

-- Participant registration retains its existing reservation semantics. Enrollment
-- binds to a current ordinary-administrator invitation and never promotes a user.
CREATE FUNCTION public.enroll_invited_administrator(proof_digest text, invite_scope text, display_name text, new_hash text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE invitation public.admin_invitations%ROWTYPE;
DECLARE enrolled_id bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(210019);
  SELECT i.* INTO invitation
    FROM public.admin_invitations i JOIN public.users u ON u.id = i.issuer_id
    JOIN public.admin_access a ON a.user_id = u.id
    WHERE i.token_hash = proof_digest AND i.scope = invite_scope AND i.tier = 'admin'
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
      AND u.role = 'admin' AND u.account_status = 'active' AND u.email_verified_at IS NOT NULL AND a.tier = 'super_admin'
    FOR UPDATE OF i;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.admin_invitations SET accepted_at = clock_timestamp() WHERE id = invitation.id;
  INSERT INTO public.users (full_name, email, password_hash, role, email_verified_at)
    VALUES (display_name, invitation.email, new_hash, 'admin', clock_timestamp()) RETURNING id INTO enrolled_id;
  INSERT INTO public.admin_access (user_id, tier, permissions) VALUES (enrolled_id, 'admin', invitation.permissions);
  INSERT INTO public.admin_security_events (action, actor_id, target_id, invitation_id)
    VALUES ('accept_invite', enrolled_id, enrolled_id, invitation.id);
  RETURN true;
END
$$;

REVOKE INSERT ON public.admin_invitations FROM tulinkup_backend;
REVOKE UPDATE (accepted_at) ON public.admin_invitations FROM tulinkup_backend;

CREATE FUNCTION public.issue_administrator_invitation(
  actor_id bigint, actor_version integer, caller_digest text, invite_id uuid,
  invite_email text, invite_scope text, proof_digest text, grants text[]
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(210019);
  PERFORM FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = actor_id AND u.role = 'admin' AND u.account_status = 'active'
      AND u.email_verified_at IS NOT NULL AND u.session_version = actor_version AND a.tier = 'super_admin'
    FOR SHARE OF u;
  IF NOT FOUND OR caller_digest IS NULL OR caller_digest !~ '^[a-f0-9]{64}$'
    OR EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = caller_digest)
  THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM public.users WHERE lower(TRIM(BOTH FROM email)) = lower(invite_email))
    OR EXISTS (SELECT FROM public.admin_invitations WHERE lower(email) = lower(invite_email)
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp())
  THEN RETURN false; END IF;
  INSERT INTO public.admin_invitations (id, issuer_id, email, scope, token_hash, tier, permissions, expires_at)
    VALUES (invite_id, actor_id, invite_email, invite_scope, proof_digest, 'admin', grants, now() + interval '24 hours');
  INSERT INTO public.admin_security_events (action, actor_id, invitation_id) VALUES ('invite', actor_id, invite_id);
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION public.guard_active_super_admin(),
  public.issue_administrator_invitation(bigint, integer, text, uuid, text, text, text, text[]),
  public.set_administrator_permissions(bigint, integer, text, bigint, integer, text[]),
  public.enroll_invited_administrator(text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.issue_administrator_invitation(bigint, integer, text, uuid, text, text, text, text[]),
  public.set_administrator_permissions(bigint, integer, text, bigint, integer, text[]),
  public.enroll_invited_administrator(text, text, text, text) TO tulinkup_backend;

COMMIT;

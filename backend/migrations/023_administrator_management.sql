BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF to_regclass('tulinkup_emergency.incidents') IS NULL THEN
    RAISE EXCEPTION 'Administrator management requires migration 022';
  END IF;
END $$;

-- Extend the domain catalog while keeping all existing direct grants valid.
CREATE OR REPLACE FUNCTION public.valid_admin_permissions(grants text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT COALESCE(array_ndims(grants), 1) = 1
    AND cardinality(grants) = (SELECT count(DISTINCT value) FROM unnest(grants) AS value)
    AND grants <@ ARRAY['overview.read','users.read','users.status','tutors.read','tutors.approve','audit.read',
      'bookings.read','classes.read','settings.read','reports.read','reports.moderate',
      'verification.read','verification.review','reviews.delete']::text[]
$$;

CREATE TABLE public.administrator_roles (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 80),
  permissions text[] NOT NULL CHECK (public.valid_admin_permissions(permissions)),
  predefined boolean NOT NULL DEFAULT false,
  CHECK (lower(name) NOT IN ('super admin','super administrator','emergency administrator')),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  retired_at timestamptz
);
CREATE UNIQUE INDEX administrator_role_names ON public.administrator_roles (lower(name)) WHERE retired_at IS NULL;

INSERT INTO public.administrator_roles (id, name, permissions, predefined) VALUES
 ('00000000-0000-0000-0000-000000000001', 'Tutor Operations Administrator', ARRAY['tutors.read','tutors.approve'], true),
 ('00000000-0000-0000-0000-000000000002', 'Trust and Safety Administrator', ARRAY['verification.read','verification.review','reports.read'], true),
 ('00000000-0000-0000-0000-000000000003', 'User Management Administrator', ARRAY['users.read','users.status'], true),
 ('00000000-0000-0000-0000-000000000004', 'Learning Operations Administrator', ARRAY['bookings.read','classes.read'], true),
 ('00000000-0000-0000-0000-000000000005', 'Content Moderation Administrator', ARRAY['reports.read','reports.moderate'], true),
 ('00000000-0000-0000-0000-000000000006', 'Customer Support Administrator', ARRAY['users.read'], true),
 ('00000000-0000-0000-0000-000000000007', 'Audit Reviewer', ARRAY['audit.read'], true);

CREATE TABLE public.administrator_role_memberships (
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  role_id uuid NOT NULL REFERENCES public.administrator_roles(id),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX administrator_role_memberships_role ON public.administrator_role_memberships (role_id);
ALTER TABLE public.administrator_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.administrator_role_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.administrator_roles, public.administrator_role_memberships
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT ON public.administrator_roles, public.administrator_role_memberships TO tulinkup_backend;
CREATE POLICY administrator_roles_read ON public.administrator_roles FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY administrator_memberships_read ON public.administrator_role_memberships FOR SELECT TO tulinkup_backend USING (true);

CREATE TABLE public.administrator_invitee_approvals (
  user_id bigint PRIMARY KEY REFERENCES public.admin_access(user_id),
  approval_reference uuid NOT NULL,
  challenge_digest text NOT NULL CHECK (challenge_digest ~ '^[a-f0-9]{64}$')
);
ALTER TABLE public.administrator_invitee_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.administrator_invitee_approvals FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT SELECT ON public.administrator_invitee_approvals TO tulinkup_backend;
CREATE POLICY administrator_invitee_approvals_read ON public.administrator_invitee_approvals
  FOR SELECT TO tulinkup_backend USING (true);

ALTER TABLE public.admin_invitations
  ADD COLUMN first_issued_at timestamptz,
  ADD COLUMN recipient_name text CHECK (length(recipient_name) BETWEEN 1 AND 150),
  ADD COLUMN role_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN accepted_user_id bigint REFERENCES public.users(id),
  ADD COLUMN delivery_status text NOT NULL DEFAULT 'unknown'
    CHECK (delivery_status IN ('unknown','pending','delivered','unconfirmed'));
CREATE INDEX administrator_invite_mailbox ON public.admin_invitations (lower(btrim(email)))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
ALTER TABLE public.admin_security_events
  ADD COLUMN administrator_role_id uuid REFERENCES public.administrator_roles(id),
  ADD COLUMN prior_role_ids uuid[],
  ADD COLUMN assigned_role_ids uuid[];
ALTER TABLE public.admin_security_events DROP CONSTRAINT IF EXISTS admin_security_events_action_check,
  ADD CONSTRAINT admin_security_events_action_check CHECK (action IN ('bootstrap', 'invite', 'revoke_invite', 'accept_invite',
    'permissions_changed', 'suspended', 'reactivated', 'login', 'logout', 'password_reset', 'review_deleted',
    'mfa_enrolled', 'mfa_recovered', 'mfa_codes_regenerated', 'mfa_step_up',
    'invite_resent', 'invite_delivery_confirmed', 'invite_delivery_unconfirmed', 'administrator_role_created',
    'administrator_role_updated', 'administrator_role_retired', 'administrator_roles_assigned',
    'administrator_sessions_revoked', 'invitee_mfa_approved'));

CREATE FUNCTION public.effective_administrator_permissions(target bigint) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY(
    SELECT DISTINCT grant_name FROM (
      SELECT unnest(a.permissions) FROM public.admin_access a WHERE a.user_id = target
      UNION ALL
      SELECT unnest(r.permissions) FROM public.administrator_roles r
        JOIN public.administrator_role_memberships m ON m.role_id = r.id
        WHERE m.user_id = target AND r.retired_at IS NULL
    ) AS grants(grant_name) ORDER BY grant_name
  )
$$;

CREATE FUNCTION public.lock_administrator_mailbox(address text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT pg_advisory_xact_lock(210023, hashtext(lower(btrim(address))))
$$;

-- This also covers ordinary and OAuth registration; the invitation acceptance
-- transaction consumes the reservation before inserting its own verified user.
CREATE FUNCTION public.guard_administrator_mailbox() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Account identity changes require READ COMMITTED' USING ERRCODE = '23514';
  END IF;
  PERFORM public.lock_administrator_mailbox(NEW.email);
  IF EXISTS (
    SELECT FROM public.admin_invitations i WHERE lower(btrim(i.email)) = lower(btrim(NEW.email))
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'Account identity is unavailable' USING ERRCODE = '23505', CONSTRAINT = 'administrator_mailbox_reserved';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER users_guard_administrator_mailbox BEFORE INSERT OR UPDATE OF email ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_administrator_mailbox();

CREATE FUNCTION public.administrator_governor(actor bigint, version integer, caller_digest text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
      JOIN public.admin_mfa_sessions s ON s.user_id = u.id
    WHERE u.id = actor AND u.session_version = version AND s.session_version = version
      AND u.role = 'admin' AND a.tier = 'super_admin' AND u.email_verified_at IS NOT NULL
      AND u.account_status = 'active' AND s.digest = caller_digest AND s.expires_at > clock_timestamp()
      AND s.seen_at > clock_timestamp() - interval '15 minutes'
      AND NOT EXISTS (SELECT FROM public.revoked_auth_sessions WHERE session_digest = caller_digest)
    FOR SHARE OF u
  )
$$;

CREATE FUNCTION public.valid_administrator_role_ids(selected uuid[]) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT selected IS NOT NULL AND cardinality(selected) <= 20
   AND cardinality(selected) = (SELECT count(*) FROM public.administrator_roles
     WHERE id = ANY(selected) AND retired_at IS NULL)
$$;

CREATE FUNCTION public.manage_administrator_invitation(
  actor bigint, version integer, caller_digest text, invitation_id uuid, address text,
  display_name text, origin text, proof_digest text, grants text[], selected uuid[], resend boolean
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  prior public.admin_invitations%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(210019);
  IF NOT public.administrator_governor(actor, version, caller_digest) THEN RETURN NULL; END IF;
  IF resend THEN
    SELECT * INTO prior FROM public.admin_invitations i WHERE i.id = invitation_id AND i.scope = origin
      AND i.tier = 'admin' AND i.accepted_at IS NULL AND i.revoked_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    address := prior.email;
    selected := prior.role_ids;
  ELSIF display_name IS NULL OR NOT public.valid_admin_permissions(grants) THEN RETURN NULL;
  END IF;
  IF NOT public.valid_administrator_role_ids(selected) THEN RETURN NULL; END IF;
  PERFORM public.lock_administrator_mailbox(address);
  IF EXISTS (SELECT FROM public.users WHERE lower(btrim(email)) = lower(btrim(address)))
    OR EXISTS (SELECT FROM public.admin_invitations i WHERE lower(btrim(i.email)) = lower(btrim(address))
      AND i.id <> invitation_id AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp())
  THEN RETURN NULL; END IF;
  IF resend THEN
    UPDATE public.admin_invitations SET token_hash = proof_digest, first_issued_at = coalesce(first_issued_at, created_at),
      created_at = statement_timestamp(), expires_at = statement_timestamp() + interval '24 hours',
      issuer_id = actor, delivery_status = 'pending' WHERE id = invitation_id;
  ELSE
    INSERT INTO public.admin_invitations (id, issuer_id, email, recipient_name, scope, token_hash, tier,
      permissions, role_ids, expires_at, delivery_status)
      VALUES (invitation_id, actor, address, display_name, origin, proof_digest, 'admin', grants,
        selected, now() + interval '24 hours', 'pending');
  END IF;
  INSERT INTO public.admin_security_events (action, actor_id, invitation_id, assigned_role_ids)
    VALUES (CASE WHEN resend THEN 'invite_resent' ELSE 'invite' END, actor, invitation_id, selected);
  RETURN address;
END
$$;

CREATE FUNCTION public.record_administrator_invite_delivery(invitation_id uuid, proof_digest text, confirmed boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE issuer bigint;
BEGIN
  UPDATE public.admin_invitations i SET delivery_status = CASE WHEN confirmed THEN 'delivered' ELSE 'unconfirmed' END
    WHERE i.id = invitation_id AND i.token_hash = proof_digest AND i.delivery_status = 'pending'
    RETURNING i.issuer_id INTO issuer;
  IF FOUND THEN
    INSERT INTO public.admin_security_events (action, actor_id, invitation_id)
      VALUES (CASE WHEN confirmed THEN 'invite_delivery_confirmed' ELSE 'invite_delivery_unconfirmed' END, issuer, invitation_id);
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.enroll_invited_administrator(proof_digest text, invite_scope text, display_name text, new_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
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
  IF NOT FOUND OR NOT public.valid_administrator_role_ids(invitation.role_ids) THEN RETURN false; END IF;
  PERFORM public.lock_administrator_mailbox(invitation.email);
  IF EXISTS (SELECT FROM public.users WHERE lower(btrim(email)) = lower(btrim(invitation.email))) THEN RETURN false; END IF;
  UPDATE public.admin_invitations SET accepted_at = clock_timestamp() WHERE id = invitation.id;
  INSERT INTO public.users (full_name, email, password_hash, role, email_verified_at)
    VALUES (coalesce(invitation.recipient_name, display_name), invitation.email, new_hash, 'admin', clock_timestamp()) RETURNING id INTO enrolled_id;
  INSERT INTO public.admin_access (user_id, tier, permissions) VALUES (enrolled_id, 'admin', invitation.permissions);
  INSERT INTO public.administrator_role_memberships SELECT enrolled_id, unnest(invitation.role_ids);
  UPDATE public.admin_invitations SET accepted_user_id = enrolled_id WHERE id = invitation.id;
  INSERT INTO public.admin_security_events (action, actor_id, target_id, invitation_id, assigned_role_ids)
    VALUES ('accept_invite', enrolled_id, enrolled_id, invitation.id, invitation.role_ids);
  RETURN true;
END
$$;

CREATE FUNCTION public.manage_administrator_role(
  actor bigint, version integer, caller_digest text, role_key uuid, role_name text,
  grants text[], expected integer, operation text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE previous text[];
DECLARE revoked uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(210019);
  IF NOT public.administrator_governor(actor, version, caller_digest) THEN RETURN false; END IF;
  IF operation = 'create' THEN
    INSERT INTO public.administrator_roles (id, name, permissions) VALUES (role_key, role_name, grants);
  ELSE
    SELECT permissions INTO previous FROM public.administrator_roles
      WHERE id = role_key AND NOT predefined AND retired_at IS NULL AND administrator_roles.version = expected FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    IF operation = 'retire' THEN
      IF EXISTS (SELECT FROM public.administrator_role_memberships WHERE role_id = role_key) THEN RETURN false; END IF;
      UPDATE public.administrator_roles SET retired_at = clock_timestamp(), version = expected + 1 WHERE id = role_key;
    ELSIF operation = 'update' THEN
      UPDATE public.administrator_roles SET name = role_name, permissions = grants, version = expected + 1 WHERE id = role_key;
    ELSE RETURN false;
    END IF;
    IF operation = 'retire' OR previous IS DISTINCT FROM grants THEN
      FOR revoked IN UPDATE public.admin_invitations SET revoked_at = clock_timestamp()
        WHERE role_key = ANY(role_ids) AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id
      LOOP
        INSERT INTO public.admin_security_events (action, actor_id, invitation_id, administrator_role_id)
          VALUES ('revoke_invite', actor, revoked, role_key);
      END LOOP;
      UPDATE public.users SET session_version = session_version + 1
        WHERE id IN (SELECT user_id FROM public.administrator_role_memberships WHERE role_id = role_key);
    END IF;
  END IF;
  INSERT INTO public.admin_security_events (action, actor_id, administrator_role_id, previous_permissions, new_permissions)
    VALUES (CASE operation WHEN 'create' THEN 'administrator_role_created' WHEN 'update' THEN 'administrator_role_updated'
      ELSE 'administrator_role_retired' END, actor, role_key, previous,
      CASE WHEN operation = 'retire' THEN previous ELSE grants END);
  RETURN true;
END
$$;

ALTER TABLE public.admin_security_events DROP CONSTRAINT IF EXISTS admin_security_event_permission_detail,
  ADD CONSTRAINT admin_security_event_permission_detail CHECK (
    (previous_permissions IS NULL AND new_permissions IS NULL) OR
    (action IN ('permissions_changed','administrator_role_updated','administrator_role_retired') AND
      previous_permissions IS NOT NULL AND new_permissions IS NOT NULL) OR
    (action = 'administrator_role_created' AND previous_permissions IS NULL AND new_permissions IS NOT NULL)
  );

CREATE FUNCTION public.manage_administrator_staff(
  actor bigint, version integer, caller_digest text, target bigint, expected integer,
  operation text, selected uuid[], enrollment_reference text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE previous uuid[];
DECLARE direct_grants text[];
DECLARE previous_status text;
DECLARE invitation uuid;
DECLARE enrollment public.admin_mfa_challenges%ROWTYPE;
DECLARE approval_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(210019);
  IF actor = target OR NOT public.administrator_governor(actor, version, caller_digest) THEN RETURN false; END IF;
  SELECT a.permissions, u.account_status INTO direct_grants, previous_status
    FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = target AND u.session_version = expected AND u.role = 'admin' AND a.tier = 'admin'
      AND u.account_status IN ('active','suspended') FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  IF operation = 'approve_mfa' THEN
    SELECT i.id INTO invitation FROM public.admin_invitations i JOIN public.users u ON u.id = target
    WHERE i.accepted_user_id = target AND i.email = u.email AND u.account_status = 'active';
    IF NOT FOUND OR EXISTS (SELECT FROM public.admin_mfa_credentials WHERE user_id = target)
      OR EXISTS (SELECT FROM public.admin_mfa_approvals WHERE user_id = target AND consumed_at IS NOT NULL)
      OR EXISTS (SELECT FROM public.admin_security_events WHERE actor_id = target AND action IN ('mfa_enrolled','mfa_recovered'))
      THEN RETURN false; END IF;
    SELECT * INTO enrollment FROM public.admin_mfa_challenges
      WHERE user_id = target AND purpose = 'enroll' AND session_version = expected AND attempts < 5
        AND expires_at > clock_timestamp() AND left(digest, 16) = enrollment_reference;
    IF NOT FOUND THEN RETURN false; END IF;
    approval_id := gen_random_uuid();
    INSERT INTO public.admin_mfa_approvals (user_id, session_version, purpose, approval_reference, expires_at)
      VALUES (target, expected, 'enroll', approval_id, enrollment.expires_at)
      ON CONFLICT (user_id) DO UPDATE SET session_version = excluded.session_version, expires_at = excluded.expires_at,
        approval_reference = excluded.approval_reference
      WHERE admin_mfa_approvals.purpose = 'enroll' AND admin_mfa_approvals.consumed_at IS NULL
        AND (admin_mfa_approvals.expires_at <= clock_timestamp() OR admin_mfa_approvals.session_version <> expected OR EXISTS (
          SELECT FROM public.administrator_invitee_approvals p WHERE p.user_id = target
            AND p.approval_reference = admin_mfa_approvals.approval_reference AND p.challenge_digest <> enrollment.digest
        ));
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.administrator_invitee_approvals (user_id, approval_reference, challenge_digest)
      VALUES (target, approval_id, enrollment.digest)
      ON CONFLICT (user_id) DO UPDATE SET approval_reference = excluded.approval_reference,
        challenge_digest = excluded.challenge_digest;
    INSERT INTO public.admin_security_events (action, actor_id, target_id, invitation_id)
      VALUES ('invitee_mfa_approved', actor, target, invitation);
    RETURN true;
  END IF;
  IF operation IN ('assign', 'revoke_access') THEN
    IF NOT public.valid_administrator_role_ids(selected) THEN RETURN false; END IF;
    SELECT ARRAY(SELECT role_id FROM public.administrator_role_memberships WHERE user_id = target ORDER BY role_id)
      INTO previous;
    IF operation = 'revoke_access' AND cardinality(selected) <> 0 THEN RETURN false; END IF;
    IF operation = 'revoke_access' AND cardinality(direct_grants) > 0 THEN
      UPDATE public.admin_access SET permissions = '{}' WHERE user_id = target;
      INSERT INTO public.admin_security_events (action, actor_id, target_id, previous_permissions, new_permissions)
        VALUES ('permissions_changed', actor, target, direct_grants, '{}');
    ELSIF operation = 'assign' AND previous = selected THEN RETURN true;
    END IF;
    IF previous IS DISTINCT FROM selected THEN
      DELETE FROM public.administrator_role_memberships WHERE user_id = target;
      INSERT INTO public.administrator_role_memberships SELECT target, unnest(selected);
      INSERT INTO public.admin_security_events (action, actor_id, target_id, prior_role_ids, assigned_role_ids)
        VALUES ('administrator_roles_assigned', actor, target, previous, selected);
    END IF;
  ELSIF operation <> 'revoke_sessions' THEN RETURN false;
  END IF;
  UPDATE public.users SET session_version = expected + 1,
    account_status = CASE WHEN operation = 'revoke_access' THEN 'suspended' ELSE account_status END
    WHERE id = target AND session_version = expected;
  IF operation = 'revoke_access' THEN
    IF previous_status = 'active' THEN
      INSERT INTO public.admin_security_events (action, actor_id, target_id) VALUES ('suspended', actor, target);
    END IF;
    UPDATE public.account_email_tokens SET consumed_at = clock_timestamp(), delivery_cipher = NULL,
      delivery_after = NULL, code_hash = NULL WHERE user_id = target AND consumed_at IS NULL;
    UPDATE public.admin_email_recovery_grants SET consumed_at = clock_timestamp()
      WHERE user_id = target AND consumed_at IS NULL;
  END IF;
  IF operation IN ('revoke_access', 'revoke_sessions') THEN
    DELETE FROM public.admin_mfa_sessions WHERE user_id = target;
    DELETE FROM public.admin_mfa_challenges WHERE user_id = target;
    INSERT INTO public.admin_security_events (action, actor_id, target_id) VALUES ('administrator_sessions_revoked', actor, target);
  END IF;
  RETURN true;
END
$$;

REVOKE EXECUTE ON FUNCTION public.issue_administrator_invitation(bigint, integer, text, uuid, text, text, text, text[]) FROM tulinkup_backend;
REVOKE ALL ON FUNCTION public.effective_administrator_permissions(bigint), public.lock_administrator_mailbox(text),
  public.guard_administrator_mailbox(), public.administrator_governor(bigint, integer, text),
  public.valid_administrator_role_ids(uuid[]),
  public.manage_administrator_invitation(bigint, integer, text, uuid, text, text, text, text, text[], uuid[], boolean),
  public.record_administrator_invite_delivery(uuid, text, boolean),
  public.manage_administrator_role(bigint, integer, text, uuid, text, text[], integer, text),
  public.manage_administrator_staff(bigint, integer, text, bigint, integer, text, uuid[], text)
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.effective_administrator_permissions(bigint),
  public.manage_administrator_invitation(bigint, integer, text, uuid, text, text, text, text, text[], uuid[], boolean),
  public.record_administrator_invite_delivery(uuid, text, boolean),
  public.manage_administrator_role(bigint, integer, text, uuid, text, text[], integer, text),
  public.manage_administrator_staff(bigint, integer, text, bigint, integer, text, uuid[], text)
  TO tulinkup_backend;
COMMIT;

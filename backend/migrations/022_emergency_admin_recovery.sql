BEGIN;
SET LOCAL lock_timeout = '5s';

-- This group is intentionally empty. A separately authenticated infrastructure
-- principal may be granted membership only through the approved operator process.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tulinkup_emergency_operator') THEN
    CREATE ROLE tulinkup_emergency_operator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'tulinkup_emergency_operator'
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
      WHERE r.rolname = 'tulinkup_emergency_operator')
    OR pg_has_role('tulinkup_backend', 'tulinkup_emergency_operator', 'MEMBER')
    OR pg_has_role('anon', 'tulinkup_emergency_operator', 'MEMBER')
    OR pg_has_role('authenticated', 'tulinkup_emergency_operator', 'MEMBER')
    OR pg_has_role('service_role', 'tulinkup_emergency_operator', 'MEMBER') THEN
    RAISE EXCEPTION 'Unsafe emergency operator role configuration';
  END IF;
  IF to_regclass('public.admin_mfa_approvals') IS NULL THEN
    RAISE EXCEPTION 'Emergency recovery requires migration 021';
  END IF;
END $$;

CREATE SCHEMA tulinkup_emergency;
REVOKE ALL ON SCHEMA tulinkup_emergency FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
GRANT USAGE ON SCHEMA tulinkup_emergency TO tulinkup_emergency_operator;

CREATE TABLE tulinkup_emergency.credentials (
  id uuid PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  digest bytea NOT NULL UNIQUE CHECK (octet_length(digest) = 32),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE tulinkup_emergency.incidents (
  id uuid PRIMARY KEY,
  credential_id uuid NOT NULL REFERENCES tulinkup_emergency.credentials(id),
  user_id bigint NOT NULL REFERENCES public.admin_access(user_id),
  target_version integer NOT NULL,
  operator_login name NOT NULL,
  replace_password boolean NOT NULL,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'authorized' CHECK (state IN ('authorized','open','restored','closed','revoked','expired')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  quarantine_version integer,
  enrollment_version integer
);
CREATE UNIQUE INDEX emergency_live_incident ON tulinkup_emergency.incidents (user_id)
  WHERE state IN ('authorized','open','restored');

CREATE TABLE tulinkup_emergency.events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id uuid REFERENCES tulinkup_emergency.incidents(id),
  credential_id uuid REFERENCES tulinkup_emergency.credentials(id),
  event_name text NOT NULL CHECK (event_name IN (
    'credential_provisioned','credential_revoked','authorized','denied','opened',
    'sessions_revoked','factors_removed','invitations_revoked','password_replaced','status_restored',
    'enrollment_authorized','enrollment_completed','closed','revoked','expired'
  )),
  actor_login name NOT NULL DEFAULT session_user,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON ALL TABLES IN SCHEMA tulinkup_emergency
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend, tulinkup_emergency_operator;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA tulinkup_emergency
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend, tulinkup_emergency_operator;

-- Owner-only authorization functions stay security invoker.
CREATE FUNCTION tulinkup_emergency.provision_credential(kit uuid, target bigint, proof_digest bytea, expiration timestamptz)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR expiration IS NULL OR expiration <= clock_timestamp()
     OR expiration > clock_timestamp() + interval '1 year'
     OR kit IS NULL OR proof_digest IS NULL OR octet_length(proof_digest) <> 32 THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(210019);
  PERFORM FROM public.admin_access a JOIN public.users u ON u.id = a.user_id
    WHERE u.id = target AND a.tier = 'super_admin' AND u.role = 'admin'
      AND u.account_status IN ('active','suspended') AND u.email_verified_at IS NOT NULL
    FOR UPDATE OF u, a;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO tulinkup_emergency.credentials (id,user_id,digest,expires_at)
    VALUES (kit,target,proof_digest,expiration) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO tulinkup_emergency.events (credential_id,event_name) VALUES (kit,'credential_provisioned');
  RETURN true;
END
$$;

CREATE FUNCTION tulinkup_emergency.authorize_recovery(
  incident uuid, kit uuid, expected_version integer, assigned_operator name, password_replacement boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE subject bigint;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR incident IS NULL
      OR expected_version IS NULL OR expected_version < 0 OR expected_version >= 2147483645
      OR password_replacement IS NULL OR assigned_operator IS NULL OR assigned_operator = session_user THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT FROM pg_roles r WHERE r.rolname = assigned_operator AND r.rolcanlogin
      AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
      AND pg_has_role(r.oid, 'tulinkup_emergency_operator', 'MEMBER')
      AND NOT pg_has_role(r.oid, 'tulinkup_backend', 'MEMBER')
      AND NOT has_any_column_privilege(r.oid, 'public.users', 'UPDATE')
      AND NOT has_table_privilege(r.oid, 'public.users', 'INSERT, DELETE')
      AND NOT has_any_column_privilege(r.oid, 'public.admin_access', 'INSERT, UPDATE')
      AND NOT has_any_column_privilege(r.oid, 'public.admin_mfa_approvals', 'INSERT, UPDATE')
  ) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  SELECT k.user_id INTO subject FROM tulinkup_emergency.credentials k
    JOIN public.users u ON u.id = k.user_id
    JOIN public.admin_access a ON a.user_id = u.id
    WHERE k.id = kit AND k.used_at IS NULL AND k.revoked_at IS NULL
      AND k.expires_at > clock_timestamp() AND u.session_version = expected_version
      AND u.role = 'admin' AND u.account_status IN ('active','suspended')
      AND u.email_verified_at IS NOT NULL AND a.tier = 'super_admin'
    FOR UPDATE OF u, a;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO tulinkup_emergency.incidents
    (id,credential_id,user_id,target_version,operator_login,replace_password,expires_at)
    VALUES (incident,kit,subject,expected_version,assigned_operator,password_replacement,clock_timestamp()+interval '15 minutes')
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,'authorized');
  RETURN true;
END
$$;

-- An authorized proof revokes old authentication, preserving the native role,
-- RBAC tier and mailbox. It grants no browser session or arbitrary SQL access.
CREATE FUNCTION tulinkup_emergency.open_recovery(incident uuid, proof text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ticket tulinkup_emergency.incidents%ROWTYPE;
DECLARE new_version integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  SELECT * INTO ticket FROM tulinkup_emergency.incidents WHERE id = incident AND operator_login = session_user;
  IF NOT FOUND OR ticket.state <> 'authorized' OR ticket.attempts >= 5 OR ticket.expires_at <= clock_timestamp() THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (ticket.id,'denied');
    RETURN false;
  END IF;
  UPDATE tulinkup_emergency.incidents SET attempts = attempts + 1 WHERE id = incident;
  PERFORM FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = ticket.user_id AND u.session_version = ticket.target_version
      AND u.role = 'admin' AND u.account_status IN ('active','suspended')
      AND u.email_verified_at IS NOT NULL AND a.tier = 'super_admin'
    FOR UPDATE OF u, a;
  IF NOT FOUND OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$' OR ticket.expires_at <= clock_timestamp() THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (ticket.id,'denied');
    RETURN false;
  END IF;
  UPDATE tulinkup_emergency.credentials SET used_at = clock_timestamp()
    WHERE id = ticket.credential_id AND user_id = ticket.user_id AND used_at IS NULL AND revoked_at IS NULL
      AND expires_at > clock_timestamp() AND digest = sha256(convert_to(proof,'UTF8'));
  IF NOT FOUND THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (ticket.id,'denied');
    RETURN false;
  END IF;

  UPDATE public.users SET session_version = session_version + 1 WHERE id = ticket.user_id
    RETURNING session_version INTO new_version;
  UPDATE tulinkup_emergency.incidents SET state = 'open', quarantine_version = new_version WHERE id = incident;
  DELETE FROM public.admin_mfa_step_up p USING public.admin_mfa_sessions s
    WHERE p.session_digest = s.digest AND s.user_id = ticket.user_id;
  DELETE FROM public.admin_mfa_sessions WHERE user_id = ticket.user_id;
  DELETE FROM public.admin_mfa_challenges WHERE user_id = ticket.user_id;
  DELETE FROM public.admin_mfa_codes WHERE user_id = ticket.user_id;
  DELETE FROM public.admin_mfa_credentials WHERE user_id = ticket.user_id;
  UPDATE public.admin_mfa_approvals SET consumed_at = clock_timestamp()
    WHERE user_id = ticket.user_id AND consumed_at IS NULL;
  UPDATE public.admin_email_recovery_grants SET consumed_at = clock_timestamp()
    WHERE user_id = ticket.user_id AND consumed_at IS NULL;
  UPDATE public.account_email_tokens SET consumed_at = clock_timestamp(), delivery_cipher = NULL,
    delivery_after = NULL, code_hash = NULL WHERE user_id = ticket.user_id AND consumed_at IS NULL;
  UPDATE public.admin_invitations SET revoked_at = clock_timestamp()
    WHERE issuer_id = ticket.user_id AND accepted_at IS NULL AND revoked_at IS NULL;
  IF FOUND THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,'invitations_revoked');
  END IF;
  INSERT INTO tulinkup_emergency.events (incident_id,event_name)
    VALUES (incident,'opened'),(incident,'sessions_revoked'),(incident,'factors_removed');
  RETURN true;
END
$$;

-- Existing password is preserved unless the independent authorization includes
-- replacement. The optional verifier is produced offline using bcrypt.
CREATE FUNCTION tulinkup_emergency.restore_enrollment(incident uuid, password_verifier text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ticket tulinkup_emergency.incidents%ROWTYPE;
DECLARE prior_status text;
DECLARE new_version integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  SELECT * INTO ticket FROM tulinkup_emergency.incidents WHERE id = incident AND operator_login = session_user;
  IF NOT FOUND OR ticket.state <> 'open' OR ticket.expires_at <= clock_timestamp()
    OR ticket.replace_password IS DISTINCT FROM (password_verifier IS NOT NULL)
    OR (password_verifier IS NOT NULL AND (length(password_verifier) <> 60
      OR password_verifier !~ '^[$]2[ab][$]1[2-5][$][./A-Za-z0-9]{53}$')) THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (ticket.id,'denied');
    RETURN false;
  END IF;
  SELECT u.account_status INTO prior_status FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = ticket.user_id AND u.session_version = ticket.quarantine_version
      AND u.role = 'admin' AND u.account_status IN ('active','suspended')
      AND u.email_verified_at IS NOT NULL AND a.tier = 'super_admin'
    FOR UPDATE OF u, a;
  IF NOT FOUND OR ticket.expires_at <= clock_timestamp()
      OR EXISTS (SELECT FROM public.admin_mfa_credentials WHERE user_id = ticket.user_id) THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (ticket.id,'denied');
    RETURN false;
  END IF;
  UPDATE public.users SET account_status = 'active', session_version = session_version + 1,
    password_hash = COALESCE(password_verifier,password_hash),
    password_reset_at = CASE WHEN password_verifier IS NULL THEN password_reset_at ELSE clock_timestamp() END
    WHERE id = ticket.user_id RETURNING session_version INTO new_version;
  DELETE FROM public.admin_mfa_challenges WHERE user_id = ticket.user_id;
  INSERT INTO public.admin_mfa_approvals (user_id,session_version,purpose,approval_reference,expires_at)
    VALUES (ticket.user_id,new_version,'enroll',incident,ticket.expires_at)
    ON CONFLICT (user_id) DO UPDATE SET session_version = excluded.session_version,purpose = excluded.purpose,
      approval_reference = excluded.approval_reference,expires_at = excluded.expires_at,consumed_at = NULL;
  UPDATE tulinkup_emergency.incidents SET state = 'restored', enrollment_version = new_version WHERE id = incident;
  INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,'enrollment_authorized');
  IF prior_status = 'suspended' THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,'status_restored');
  END IF;
  IF password_verifier IS NOT NULL THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,'password_replaced');
  END IF;
  RETURN true;
END
$$;

-- Caller checks happen in the public-facing SQL functions below. No direct
-- access to settlement or its tables is granted to the operator group.
CREATE FUNCTION tulinkup_emergency.settle(incident uuid, final_state text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE ticket tulinkup_emergency.incidents%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
    OR final_state IS NULL OR final_state NOT IN ('closed','revoked','expired') THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  SELECT * INTO ticket FROM tulinkup_emergency.incidents WHERE id = incident;
  IF NOT FOUND OR ticket.state NOT IN ('authorized','open','restored') THEN RETURN false; END IF;
  PERFORM FROM public.users WHERE id = ticket.user_id FOR UPDATE;
  UPDATE tulinkup_emergency.incidents SET state = final_state
    WHERE id = incident AND state IN ('authorized','open','restored');
  IF NOT FOUND THEN RETURN false; END IF;
  -- End unused enrollment authority. Never revoke a completed, ordinary MFA
  -- session merely because its emergency operator session was closed.
  UPDATE public.admin_mfa_approvals SET consumed_at = clock_timestamp()
    WHERE approval_reference = incident AND consumed_at IS NULL;
  IF FOUND THEN
    DELETE FROM public.admin_mfa_challenges WHERE user_id = ticket.user_id AND session_version = ticket.enrollment_version;
  END IF;
  INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (incident,final_state);
  RETURN true;
END
$$;

CREATE FUNCTION tulinkup_emergency.close_recovery(incident uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE owned uuid;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  SELECT id INTO owned FROM tulinkup_emergency.incidents
    WHERE id = incident AND operator_login = session_user AND state IN ('open','restored')
      AND expires_at > clock_timestamp();
  IF owned IS NULL OR NOT tulinkup_emergency.settle(incident,'closed') THEN
    INSERT INTO tulinkup_emergency.events (incident_id,event_name) VALUES (owned,'denied');
    RETURN false;
  END IF;
  RETURN true;
END
$$;

CREATE FUNCTION tulinkup_emergency.revoke_recovery(incident uuid)
RETURNS boolean LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT tulinkup_emergency.settle(incident,'revoked')
$$;

CREATE FUNCTION tulinkup_emergency.revoke_credential(kit uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE entry record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  UPDATE tulinkup_emergency.credentials SET revoked_at = clock_timestamp() WHERE id = kit AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  FOR entry IN SELECT id FROM tulinkup_emergency.incidents
      WHERE credential_id = kit AND state IN ('authorized','open','restored') LOOP
    PERFORM tulinkup_emergency.settle(entry.id,'revoked');
  END LOOP;
  INSERT INTO tulinkup_emergency.events (credential_id,event_name) VALUES (kit,'credential_revoked');
  RETURN true;
END
$$;

CREATE FUNCTION tulinkup_emergency.expire_recoveries()
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE entry record;
DECLARE expired integer := 0;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(210019);
  FOR entry IN SELECT id FROM tulinkup_emergency.incidents
      WHERE state IN ('authorized','open','restored') AND expires_at <= clock_timestamp() LOOP
    IF tulinkup_emergency.settle(entry.id,'expired') THEN expired := expired + 1; END IF;
  END LOOP;
  RETURN expired;
END
$$;

CREATE FUNCTION tulinkup_emergency.my_events(incident uuid)
RETURNS TABLE (event_name text, occurred_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT e.event_name,e.occurred_at FROM tulinkup_emergency.events e
    JOIN tulinkup_emergency.incidents i ON i.id = e.incident_id
    WHERE i.id = incident AND i.operator_login = session_user ORDER BY e.id
$$;

-- Preserve the two-factor enrollment invariant after ordinary replacement.
-- Emergency quarantine is the only path allowed to leave an enrolled Super
-- Admin with zero factors, and requires the corresponding versioned incident.
CREATE FUNCTION tulinkup_emergency.guard_super_admin_factors()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE current_version integer;
DECLARE remaining bigint;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id = OLD.user_id THEN RETURN NULL; END IF;
  SELECT u.session_version INTO current_version FROM public.users u
    JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = OLD.user_id AND a.tier = 'super_admin' AND u.role = 'admin'
    FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO remaining FROM public.admin_mfa_credentials WHERE user_id = OLD.user_id;
  IF remaining < 2 AND NOT (remaining = 0 AND EXISTS (
    SELECT FROM tulinkup_emergency.incidents i
      WHERE i.user_id = OLD.user_id AND i.quarantine_version = current_version
  )) THEN
    RAISE EXCEPTION 'Super Admin factor removal requires completed replacement or authorized quarantine' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER guard_super_admin_factors
  AFTER DELETE OR UPDATE ON public.admin_mfa_credentials
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION tulinkup_emergency.guard_super_admin_factors();

CREATE FUNCTION tulinkup_emergency.guard_recovery_anchor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE subject bigint;
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    IF OLD.role <> 'admin' OR NEW.role = 'admin' THEN RETURN NEW; END IF;
    subject := OLD.id;
  ELSE
    IF OLD.tier <> 'super_admin' OR (NEW.tier = 'super_admin' AND NEW.user_id = OLD.user_id) THEN RETURN NEW; END IF;
    subject := OLD.user_id;
  END IF;
  PERFORM FROM public.users WHERE id = subject FOR UPDATE;
  IF EXISTS (SELECT FROM tulinkup_emergency.credentials
    WHERE user_id = subject AND used_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp())
    OR EXISTS (SELECT FROM tulinkup_emergency.incidents
      WHERE user_id = subject AND state IN ('authorized','open','restored') AND expires_at > clock_timestamp()) THEN
    RAISE EXCEPTION 'Reconcile the emergency recovery anchor before changing its role' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_emergency_native_role BEFORE UPDATE OF role ON public.users
  FOR EACH ROW EXECUTE FUNCTION tulinkup_emergency.guard_recovery_anchor();
CREATE TRIGGER guard_emergency_tier BEFORE UPDATE OF tier, user_id ON public.admin_access
  FOR EACH ROW EXECUTE FUNCTION tulinkup_emergency.guard_recovery_anchor();

-- Link completion to the existing verified MFA enrollment event without
-- introducing an application recovery route or changing the MFA ceremony.
CREATE FUNCTION tulinkup_emergency.record_enrollment_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE incident uuid;
BEGIN
  SELECT i.id INTO incident FROM tulinkup_emergency.incidents i
    JOIN public.admin_mfa_approvals a ON a.approval_reference = i.id AND a.user_id = i.user_id
    JOIN public.users u ON u.id = i.user_id
    WHERE i.user_id = NEW.actor_id AND i.state = 'restored'
      AND a.session_version = i.enrollment_version AND a.consumed_at IS NOT NULL
      AND u.session_version = i.enrollment_version + 1;
  IF FOUND THEN
    -- The enclosing MFA transaction already holds the user lock.
    UPDATE tulinkup_emergency.incidents SET state = 'closed' WHERE id = incident AND state = 'restored';
    IF FOUND THEN
      INSERT INTO tulinkup_emergency.events (incident_id,event_name)
        VALUES (incident,'enrollment_completed'),(incident,'closed');
    END IF;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER record_emergency_enrollment
  AFTER INSERT ON public.admin_security_events FOR EACH ROW WHEN (NEW.action = 'mfa_enrolled')
  EXECUTE FUNCTION tulinkup_emergency.record_enrollment_completion();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA tulinkup_emergency
  FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend, tulinkup_emergency_operator;
GRANT EXECUTE ON FUNCTION tulinkup_emergency.open_recovery(uuid,text),
  tulinkup_emergency.restore_enrollment(uuid,text), tulinkup_emergency.close_recovery(uuid),
  tulinkup_emergency.my_events(uuid) TO tulinkup_emergency_operator;

COMMIT;

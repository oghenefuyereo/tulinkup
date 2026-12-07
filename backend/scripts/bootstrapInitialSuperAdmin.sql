-- Operator-only, loaded inside an explicit READ COMMITTED transaction after drain.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION pg_temp.bootstrap_initial_super_admin(candidate_id bigint, expected_version integer)
RETURNS integer
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
  new_version integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR candidate_id IS NULL
     OR expected_version IS NULL OR expected_version < 0 OR expected_version >= 2147483647 THEN
    RAISE EXCEPTION 'Invalid bootstrap input or isolation';
  END IF;
  PERFORM pg_advisory_xact_lock(210019);
  LOCK TABLE public.oauth_accounts IN SHARE MODE;
  IF EXISTS (SELECT FROM public.admin_access) THEN
    RAISE EXCEPTION 'Administrator access was already initialized';
  END IF;

  UPDATE public.users u SET session_version = session_version + 1
  WHERE u.id = candidate_id AND u.role = 'admin' AND u.account_status = 'active'
    AND u.email_verified_at IS NOT NULL AND u.session_version = expected_version
    AND u.password_hash <> 'pending-email-registration'
    AND NOT EXISTS (SELECT FROM public.oauth_accounts o WHERE o.user_id = u.id)
  RETURNING session_version INTO new_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Approved administrator bootstrap state changed';
  END IF;

  INSERT INTO public.admin_access (user_id, tier) VALUES (candidate_id, 'super_admin');
  INSERT INTO public.admin_security_events (actor_id, target_id, action)
    VALUES (candidate_id, candidate_id, 'bootstrap');
  RETURN new_version;
END
$$;

REVOKE ALL ON FUNCTION pg_temp.bootstrap_initial_super_admin(bigint, integer) FROM PUBLIC;

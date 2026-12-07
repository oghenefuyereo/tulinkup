-- Operator-only. Load inside an explicit READ COMMITTED transaction.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION pg_temp.approve_admin_mfa(candidate_id bigint, expected_version integer, approval_purpose text, reference_id uuid)
RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' OR reference_id IS NULL
      OR approval_purpose IS NULL OR approval_purpose NOT IN ('enroll', 'recover') THEN
    RETURN false;
  END IF;
  PERFORM FROM public.users u JOIN public.admin_access a ON a.user_id = u.id
    WHERE u.id = candidate_id AND u.session_version = expected_version AND u.role = 'admin'
      AND u.account_status = 'active' AND u.email_verified_at IS NOT NULL FOR UPDATE OF u;
  IF NOT FOUND THEN RETURN false; END IF;
  IF (approval_purpose = 'recover') IS DISTINCT FROM
      (EXISTS (SELECT FROM public.admin_mfa_credentials WHERE user_id = candidate_id)) THEN
    RETURN false;
  END IF;
  INSERT INTO public.admin_mfa_approvals (user_id,session_version,purpose,approval_reference,expires_at)
    VALUES (candidate_id,expected_version,approval_purpose,reference_id,clock_timestamp()+interval '15 minutes')
    ON CONFLICT (user_id) DO UPDATE SET session_version = excluded.session_version, purpose = excluded.purpose,
      approval_reference = excluded.approval_reference, expires_at = excluded.expires_at, consumed_at = NULL
    WHERE admin_mfa_approvals.approval_reference <> excluded.approval_reference
      AND (admin_mfa_approvals.consumed_at IS NOT NULL OR admin_mfa_approvals.expires_at <= clock_timestamp()
        OR admin_mfa_approvals.session_version <> excluded.session_version);
  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION pg_temp.approve_admin_mfa(bigint,integer,text,uuid) FROM PUBLIC;

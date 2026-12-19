BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- Course-only capability. Never changes the personal account role.
CREATE FUNCTION public.personal_educator_application_status(p_actor bigint)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.status FROM public.tutor_applications a
 JOIN public.users u ON u.id=a.tutor_user_id
 WHERE u.id=p_actor AND u.role='student' AND u.account_status='active'
 AND u.email_verified_at IS NOT NULL AND a.environment='live'
 ORDER BY a.revision DESC LIMIT 1;
$$;
CREATE FUNCTION public.personal_educator_course_access(p_actor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT COALESCE(public.personal_educator_application_status(p_actor) IN ('submitted','under_review','resubmitted'),false)
 AND EXISTS (SELECT FROM public.tutor_profiles WHERE user_id=p_actor AND approval_status='approved');
$$;
REVOKE ALL ON FUNCTION public.personal_educator_application_status(bigint),public.personal_educator_course_access(bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.personal_educator_application_status(bigint),public.personal_educator_course_access(bigint) TO tulinkup_backend;

CREATE OR REPLACE FUNCTION public.course_can_manage(p_actor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.users u JOIN public.tutor_profiles tp ON tp.user_id=u.id
 WHERE u.id=p_actor AND u.role='tutor' AND u.account_status='active'
 AND u.email_verified_at IS NOT NULL AND tp.approval_status='approved')
 OR public.personal_educator_course_access(p_actor);
$$;
CREATE OR REPLACE FUNCTION public.course_require_manager(p_actor bigint)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_role text; v_status text;
BEGIN
 SELECT role INTO v_role FROM public.users WHERE id=p_actor AND role IN ('student','tutor')
 AND account_status='active' AND email_verified_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Course authoring unavailable.' USING ERRCODE='42501'; END IF;
 IF v_role='student' THEN
   SELECT status INTO v_status FROM public.tutor_applications
   WHERE tutor_user_id=p_actor AND environment='live' ORDER BY revision DESC LIMIT 1 FOR SHARE;
   IF v_status IS NULL OR v_status NOT IN ('submitted','under_review','resubmitted') THEN
     RAISE EXCEPTION 'Course authoring unavailable.' USING ERRCODE='42501';
   END IF;
 END IF;
 PERFORM user_id FROM public.tutor_profiles WHERE user_id=p_actor AND approval_status='approved' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Course authoring unavailable.' USING ERRCODE='42501'; END IF;
END;
$$;
COMMIT;

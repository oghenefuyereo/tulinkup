-- Sandbox information request transition. Apply transactionally.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE POLICY application_information_transition ON public.tutor_applications
FOR UPDATE TO tulinkup_backend
USING (environment = 'test' AND status IN ('submitted','under_review','resubmitted'))
WITH CHECK (environment = 'test' AND status = 'information_required');
-- Permissive RLS policies combine with OR; enforce the transition independently.
CREATE FUNCTION public.guard_application_information_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.status <> 'draft' OR NEW.status = 'information_required' THEN
    IF OLD.status NOT IN ('submitted','under_review','resubmitted')
       OR NEW.status <> 'information_required'
       OR OLD.environment <> 'test'
       OR NEW.write_version <> OLD.write_version + 1
       OR NOT EXISTS (SELECT 1 FROM public.tutor_application_information_requests r WHERE r.application_id = OLD.id)
    THEN RAISE EXCEPTION 'Invalid application transition'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_application_information_transition BEFORE UPDATE ON public.tutor_applications
FOR EACH ROW EXECUTE FUNCTION public.guard_application_information_transition();
CREATE POLICY application_information_event ON public.tutor_application_events
FOR INSERT TO tulinkup_backend WITH CHECK (
  event_type = 'information_requested' AND EXISTS (
    SELECT 1 FROM public.tutor_applications a WHERE a.id = application_id
    AND a.environment = 'test' AND a.status = 'information_required'
    AND a.tutor_user_id <> actor_user_id
  ) AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_user_id AND u.role = 'admin' AND u.account_status = 'active')
);

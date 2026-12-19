BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- Preference only: it cannot change the identity, role or verification status.
CREATE TABLE public.personal_workspace_preferences (
 user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK(mode IN ('learner','educator','professional')),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.personal_workspace_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_workspace_preferences FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT SELECT ON public.personal_workspace_preferences TO tulinkup_backend;
CREATE POLICY personal_workspace_backend_read ON public.personal_workspace_preferences
 FOR SELECT TO tulinkup_backend USING (true);

CREATE FUNCTION public.set_personal_workspace_mode(actor bigint, ver integer, selected text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF selected IS NULL OR selected NOT IN ('learner','educator','professional') THEN
  RAISE EXCEPTION 'Invalid workspace' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.users WHERE id=actor AND session_version=ver
  AND role IN ('student','tutor') AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 INSERT INTO public.personal_workspace_preferences(user_id,mode)
 VALUES(actor,selected) ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode,updated_at=clock_timestamp();
 RETURN selected;
END;
$$;
REVOKE ALL ON FUNCTION public.set_personal_workspace_mode(bigint,integer,text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.set_personal_workspace_mode(bigint,integer,text) TO tulinkup_backend;

-- Preserve all existing job visibility, campus affiliation, candidate ownership,
-- interview and employer checks. Only expand the verified personal-account
-- eligibility predicate in the two existing recruitment functions.
-- Abort atomically if staging has an unexpected function revision.
DO $$
DECLARE
 fn regprocedure;
 original text;
 changed text;
 expected integer;
 found_count integer;
BEGIN
 FOREACH fn IN ARRAY ARRAY[
  'public.hiring_api(text,text,bigint,integer,text,text,jsonb)'::regprocedure,
  'public.hiring_thread(text,bigint,uuid,uuid,text,jsonb)'::regprocedure
 ] LOOP
  original:=pg_get_functiondef(fn);
  expected:=CASE WHEN fn='public.hiring_api(text,text,bigint,integer,text,text,jsonb)'::regprocedure THEN 2 ELSE 1 END;
  found_count:=(length(original)-length(replace(original,'role=''student''','')))/length('role=''student''');
  IF found_count<>expected THEN RAISE EXCEPTION 'Unexpected recruitment eligibility definition for %',fn; END IF;
  changed:=replace(original,'role=''student''','role IN (''student'',''tutor'')');
  EXECUTE changed;
 END LOOP;
END $$;

COMMIT;

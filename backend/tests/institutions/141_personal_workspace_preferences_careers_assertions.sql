-- Run after migration 141. Test data is rolled back.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok141(label text,passed boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF passed IS DISTINCT FROM true THEN RAISE EXCEPTION 'Phase 141 failed: %',label; END IF; END $$;
DO $$
DECLARE
 uid bigint:=991000000000+floor(random()*10000000)::bigint;
 sc text:='https://workspace-'||gen_random_uuid()||'.invalid';
 firm uuid:=gen_random_uuid(); job_key uuid:=gen_random_uuid(); candidate uuid:=gen_random_uuid();
 result jsonb; proof text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid,'Learner fixture',gen_random_uuid()||'@example.invalid','fixture','student','active',now(),0),
 (uid+1,'Tutor fixture',gen_random_uuid()||'@example.invalid','fixture','tutor','active',now(),0),
 (uid+2,'Unverified fixture',gen_random_uuid()||'@example.invalid','fixture','tutor','active',NULL,0);
 PERFORM pg_temp.ok141('learner selects educator mode',public.set_personal_workspace_mode(uid,0,'educator')='educator');
 PERFORM pg_temp.ok141('tutor selects professional mode',public.set_personal_workspace_mode(uid+1,0,'professional')='professional');
 PERFORM pg_temp.ok141('preferences isolated',(SELECT mode FROM public.personal_workspace_preferences WHERE user_id=uid)='educator');
 PERFORM pg_temp.ok141('identity unchanged',(SELECT role FROM public.users WHERE id=uid)='student' AND (SELECT role FROM public.users WHERE id=uid+1)='tutor');
 BEGIN
  PERFORM public.set_personal_workspace_mode(uid,1,'learner'); RAISE EXCEPTION 'Stale session accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.set_personal_workspace_mode(uid,0,'admin'); RAISE EXCEPTION 'Invalid mode accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM pg_temp.ok141('no direct backend writes',NOT has_table_privilege('tulinkup_backend','public.personal_workspace_preferences','INSERT') AND NOT has_table_privilege('tulinkup_backend','public.personal_workspace_preferences','UPDATE'));
 PERFORM pg_temp.ok141('anonymous cannot save',NOT has_function_privilege('anon','public.set_personal_workspace_mode(bigint,integer,text)','EXECUTE'));
 INSERT INTO public.hiring_employers(id,scope,email,state,profile,session_hash,until_at)
 VALUES(firm,sc,firm||'@example.invalid','approved','{"name":"Fixture Employer"}',proof,now()+interval '1 hour');
 INSERT INTO public.hiring_jobs(id,scope,company,org,info,deadline)
 VALUES(job_key,sc,firm,'Fixture Employer','{"title":"Fixture job","type":"Full-time","location":"Canada","arrangement":"Remote","description":"Fixture opportunity","pay":"CAD 20"}',now()+interval '7 days');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'saveProfile','{"profile":{"skills":"Design"}}');
 PERFORM pg_temp.ok141('tutor career profile',public.hiring_api(sc,'student',uid+1,NULL,NULL,'profile','{}')#>>'{profile,skills}'='Design');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',jsonb_build_object('id',candidate,'job',job_key,'consent',true,'letter','Fixture'));
 PERFORM pg_temp.ok141('own candidature',EXISTS(SELECT FROM public.hiring_candidates WHERE id=candidate AND student=uid+1 AND hiring_candidates.job=job_key));
 PERFORM pg_temp.ok141('another personal account does not see application',public.hiring_api(sc,'student',uid,NULL,NULL,'mine','{"page":0,"filter":"all"}')->'items'='[]'::jsonb);
 PERFORM pg_temp.ok141('tutor candidate thread available',jsonb_typeof(public.hiring_api(sc,'student',uid+1,NULL,NULL,'thread',jsonb_build_object('id',candidate))->'messages')='array');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'profile','{}'); RAISE EXCEPTION 'Unverified tutor accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT 'Phase 141 assertions passed' AS result;
ROLLBACK;

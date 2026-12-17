-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase106(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok106(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase106(test_name,result) VALUES(label,'PASS');
END;
$$;
DO $$
DECLARE
 sc text:='https://fixture-'||gen_random_uuid()::text||'.invalid';
 addr text:=gen_random_uuid()::text||'@campus.invalid';
 info jsonb:='{"institution":"Test campus","representative":"Test","website":"https://campus.invalid","country":"Canada","role":"Dean","demo":true,"size":"Under 500","type":"College","services":["Courses"]}';
 uid bigint:=980000000000+floor(random()*10000000)::bigint;
 h text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 token1 text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 token2 text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 token3 text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 application uuid; second_id uuid; v jsonb; j jsonb; r text; tab text; fn text; denied boolean;
 challenge_id uuid; staff_key uuid; primary_key uuid;
 profile jsonb:='{"authorized":true,"name":"Campus","summary":"A verified college","color":"#223344"}';
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid,'Partnership fixture',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier) VALUES(uid,'super_admin');
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(h,uid,0,now()+interval '5 minutes');
 application:=(public.institution_apply(sc,addr,info,token1)->>'id')::uuid;
 PERFORM public.institution_verify(sc,token1);
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,0,'invite',jsonb_build_object('digest',token1));
  RAISE EXCEPTION 'Unapproved allowed';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok106('Pending denied',true); END;
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'approved','Fixture approval');
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,token3,application,0,'get','{}');
  RAISE EXCEPTION 'Missing MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok106('Wrong session denied',true); END;
 v:=public.institution_setup(sc,uid,0,h,application,0,'get','{}');
 PERFORM pg_temp.ok106('No automatic activation',v->>'status'='new' AND v->>'domain'='campus.invalid');
 v:=public.institution_setup(sc,uid,0,h,application,0,'invite',jsonb_build_object('digest',token1));
 primary_key:=(v->>'invitation')::uuid;
 PERFORM pg_temp.ok106('Verified application address',v->>'recipient'=addr AND v->>'version'='1');
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,1,'invite',jsonb_build_object('digest',token2));
  RAISE EXCEPTION 'Missing cooldown';
 EXCEPTION WHEN SQLSTATE 'P0429' THEN PERFORM pg_temp.ok106('Invitation cooldown',true); END;
 UPDATE public.institution_staff SET expires_at=now()-interval '1 minute',invited_at=now()-interval '2 minutes' WHERE id=primary_key;
 BEGIN
  PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'preview',jsonb_build_object('digest',token1));
  RAISE EXCEPTION 'Expired allowed';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok106('Expired link denied',true); END;
 PERFORM public.institution_setup(sc,uid,0,h,application,1,'invite',jsonb_build_object('digest',token2));
 BEGIN
  PERFORM public.institution_setup(sc||'x',NULL,NULL,NULL,NULL,NULL,'preview',jsonb_build_object('digest',token2));
  RAISE EXCEPTION 'Cross-scope allowed';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok106('Environment isolated',true); END;
 v:=public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'preview',jsonb_build_object('digest',token2));
 challenge_id:=(v->>'challenge')::uuid;
 PERFORM pg_temp.ok106('Primary preview excludes identity and private fields',v->>'primary'='true' AND NOT (v ?| ARRAY['staff','email','digest','events','review_note']));
 BEGIN
  PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',jsonb_build_object('digest',token2,'authorized',true));
  RAISE EXCEPTION 'Missing profile accepted';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok106('Profile required',true); END;
 v:=public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',profile||jsonb_build_object('digest',token2));
 PERFORM pg_temp.ok106('Profile submitted for review',v->>'status'='review' AND v->>'version'='3');
 PERFORM pg_temp.ok106('Pending access disabled',NOT public.institution_staff_active(sc,application,primary_key));
 BEGIN
  PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',profile||jsonb_build_object('digest',token2));
  RAISE EXCEPTION 'Replay';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok106('Single use enforced',true); END;
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Manual review"}');
  RAISE EXCEPTION 'Missing DNS';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok106('Activation requires DNS',true); END;
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,3,'verify',jsonb_build_object('challenge',gen_random_uuid()));
  RAISE EXCEPTION 'Wrong challenge';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok106('Challenge mismatch',true); END;
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'verify',jsonb_build_object('challenge',challenge_id));
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Manual review"}');
  RAISE EXCEPTION 'Stale update';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok106('Revision protected',true); END;
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,4,'activate','{}');
  RAISE EXCEPTION 'Reason missing';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok106('Activation note required',true); END;
 PERFORM public.institution_setup(sc,uid,0,h,application,4,'activate','{"reason":"Manual review"}');
 PERFORM pg_temp.ok106('Primary active',public.institution_staff_active(sc,application,primary_key));
 PERFORM pg_temp.ok106('Primary isolated',NOT public.institution_staff_active(sc,gen_random_uuid(),primary_key));
 BEGIN
  PERFORM public.institution_setup(sc,uid,0,h,application,5,'staff',jsonb_build_object('email','other@example.invalid','digest',token3));
  RAISE EXCEPTION 'Wrong domain';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok106('Off-domain staff denied',true); END;
 v:=public.institution_setup(sc,uid,0,h,application,5,'staff',jsonb_build_object('email','other@campus.invalid','digest',token3));
 staff_key:=(v->>'invitation')::uuid;
 PERFORM pg_temp.ok106('Unaccepted staff inactive',NOT public.institution_staff_active(sc,application,staff_key));
 PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',jsonb_build_object('digest',token3,'authorized',true));
 PERFORM pg_temp.ok106('Staff accepts',public.institution_staff_active(sc,application,staff_key));
 PERFORM public.institution_setup(sc,uid,0,h,application,7,'revoke',jsonb_build_object('staffId',staff_key));
 PERFORM pg_temp.ok106('Staff revoked',NOT public.institution_staff_active(sc,application,staff_key));
 PERFORM public.institution_setup(sc,uid,0,h,application,8,'suspend','{"reason":"Pause test"}');
 PERFORM pg_temp.ok106('Suspension disables access',NOT public.institution_staff_active(sc,application,primary_key));
 v:=public.institution_setup(sc,uid,0,h,application,9,'get','{}');
 PERFORM pg_temp.ok106('Suspension rotates DNS',v->>'verified' IS NULL AND (v->>'challenge')::uuid<>challenge_id);
 PERFORM pg_temp.ok106('Admin view excludes tokens',position(token3 IN v::text)=0 AND position(token2 IN v::text)=0);
 PERFORM public.institution_setup(sc,uid,0,h,application,9,'verify',jsonb_build_object('challenge',v->>'challenge'));
 PERFORM public.institution_setup(sc,uid,0,h,application,10,'activate','{"reason":"Verified again"}');
 PERFORM pg_temp.ok106('Reactivation preserves revocations',public.institution_staff_active(sc,application,primary_key) AND NOT public.institution_staff_active(sc,application,staff_key));
 PERFORM public.institution_setup(sc,uid,0,h,application,11,'deactivate','{"reason":"End test"}');
 PERFORM pg_temp.ok106('Closed and revoked',NOT public.institution_staff_active(sc,application,primary_key));
 PERFORM pg_temp.ok106('Audited once per change',(SELECT count(*) FROM public.institution_onboarding_events WHERE application_id=application)=12);
 PERFORM pg_temp.ok106('No personal registration',NOT EXISTS(SELECT FROM public.users WHERE email=addr));
 FOREACH tab IN ARRAY ARRAY['public.institution_profiles','public.institution_staff','public.institution_onboarding_events'] LOOP
  PERFORM pg_temp.ok106(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok106(tab||' restricted '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  PERFORM pg_temp.ok106('Setup RPC '||r,has_function_privilege(r,'public.institution_setup(text,bigint,integer,text,uuid,integer,text,jsonb)','EXECUTE')=(r='tulinkup_backend'));
  PERFORM pg_temp.ok106('Staff helper private '||r,NOT has_function_privilege(r,'public.institution_staff_active(text,uuid,uuid)','EXECUTE'));
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase106 ORDER BY n;
ROLLBACK;

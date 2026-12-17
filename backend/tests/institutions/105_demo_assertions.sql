-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase105(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok105(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase105(test_name,result) VALUES(label,'PASS');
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
 s1 uuid; s2 uuid; dt timestamptz:=date_trunc('minute',clock_timestamp())+interval '8 minutes';
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid,'Partnership fixture',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier) VALUES(uid,'super_admin');
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(h,uid,0,now()+interval '5 minutes');
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid+1,'Assigned host',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier,permissions) VALUES(uid+1,'admin',ARRAY['demos.host']);
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(token3,uid+1,0,now()+interval '5 minutes');
 application:=(public.institution_apply(sc,addr,info,token1)->>'id')::uuid;
 second_id:=(public.institution_apply(sc,'new-'||addr,info,token2)->>'id')::uuid;
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,application,'list',NULL,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Unverified allowed';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok105('Unverified denied',true); END;
 v:=public.institution_verify(sc,token1);
 PERFORM pg_temp.ok105('Verified identity',(v->>'applicationId')::uuid=application);
 PERFORM public.institution_verify(sc,token2);
 BEGIN
  PERFORM public.institution_demo(sc,uid,0,token3,NULL,'list',NULL,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Bad MFA allowed';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok105('Wrong MFA session denied',true); END;
 BEGIN
  PERFORM public.institution_demo(sc,uid+1,0,token3,NULL,'requests',NULL,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Host got requests';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok105('Host only cannot see requests',true); END;
 BEGIN
  PERFORM public.institution_demo(sc||'x',NULL,NULL,NULL,application,'list',NULL,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Wrong scope';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok105('Guest scope enforced',true); END;
 v:=public.institution_demo(sc,uid,0,h,NULL,'requests',NULL,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Verified requests',jsonb_array_length(v->'items')=2);
 s1:=(public.institution_demo(sc,uid,0,h,NULL,'add',NULL,NULL,uid+1,dt,0)->>'id')::uuid;
 s2:=(public.institution_demo(sc,uid,0,h,NULL,'add',NULL,NULL,uid+1,dt+interval '1 day',0)->>'id')::uuid;
 BEGIN
  PERFORM public.institution_demo(sc,uid,0,h,NULL,'add',NULL,NULL,uid+1,dt+interval '29 minutes',0);
  RAISE EXCEPTION 'Overlap allowed';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok105('Overlapping slot denied',true); END;
 v:=public.institution_demo(sc,NULL,NULL,NULL,application,'list',NULL,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Guest sees anonymous times',jsonb_array_length(v->'available')=2 AND v#>>'{available,0,host}' IS NULL AND v->>'hosts' IS NULL);
 v:=public.institution_demo(sc,NULL,NULL,NULL,application,'book',s2,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Guest reservation',v->>'state'='scheduled');
 PERFORM pg_temp.ok105('Both parties confirmations and reminders',(SELECT count(*) FROM public.institution_demo_jobs WHERE demo_id=s2)=6);
 PERFORM pg_temp.ok105('Worker scope',public.institution_demo_worker(sc||'x','claim',NULL,NULL,NULL)='{}'::jsonb);
 j:=public.institution_demo_worker(sc,'claim',NULL,NULL,NULL);
 PERFORM pg_temp.ok105('Claim confirmation',j->>'kind'='confirmed');
 PERFORM pg_temp.ok105('Wrong lease rejected',public.institution_demo_worker(sc,'finish',(j->>'id')::uuid,gen_random_uuid(),true)->>'updated'='false');
 PERFORM pg_temp.ok105('Finish once',public.institution_demo_worker(sc,'finish',(j->>'id')::uuid,(j->>'lease')::uuid,true)->>'updated'='true');
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,second_id,'book',s2,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Duplicate booking';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok105('Double booking denied',true); END;
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,application,'book',s1,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Second booking';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok105('One reservation per request',true); END;
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,second_id,'cancel',s2,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Guest changed another booking';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok105('Guest isolation',true); END;
 v:=public.institution_demo(sc,NULL,NULL,NULL,application,'move',s1,s2,NULL,NULL,0);
 PERFORM pg_temp.ok105('Reschedule',v->>'state'='scheduled' AND EXISTS(SELECT FROM public.institution_demos WHERE id=s2 AND state='cancelled'));
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,application,'join',s1,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Guest joined early';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok105('Wait for host',true); END;
 BEGIN
  PERFORM public.institution_demo(sc,uid,0,h,NULL,'start',s1,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Unassigned host';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok105('Unassigned super admin denied',true); END;
 v:=public.institution_demo(sc,uid+1,0,token3,NULL,'start',s1,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Assigned host starts',v->>'state'='live');
 PERFORM pg_temp.ok105('Live room allowed',public.institution_demo_worker(sc,'check',s1,NULL,NULL)->>'allowed'='true');
 PERFORM pg_temp.ok105('Guest joins',public.institution_demo(sc,NULL,NULL,NULL,application,'join',s1,NULL,NULL,NULL,0)->>'state'='live');
 BEGIN
  PERFORM public.institution_demo(sc,NULL,NULL,NULL,application,'end',s1,NULL,NULL,NULL,0);
  RAISE EXCEPTION 'Guest ended call';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok105('Guest cannot end',true); END;
 PERFORM public.institution_demo(sc,uid+1,0,token3,NULL,'end',s1,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Ended room denied',public.institution_demo_worker(sc,'check',s1,NULL,NULL)->>'allowed'='false');
 PERFORM pg_temp.ok105('History',jsonb_array_length(public.institution_demo(sc,uid,0,h,NULL,'history',NULL,NULL,NULL,NULL,0)->'items')=2);
 s2:=(public.institution_demo(sc,uid,0,h,NULL,'add',NULL,NULL,uid,dt+interval '1 day',0)->>'id')::uuid;
 PERFORM public.institution_demo(sc,uid,0,h,second_id,'book',s2,NULL,NULL,NULL,0);
 PERFORM public.institution_demo(sc,NULL,NULL,NULL,second_id,'cancel',s2,NULL,NULL,NULL,0);
 PERFORM pg_temp.ok105('Guest cancellation emails',(SELECT count(*) FROM public.institution_demo_jobs WHERE demo_id=s2 AND kind='cancelled')=2);
 s2:=(public.institution_demo(sc,uid,0,h,NULL,'add',NULL,NULL,uid,dt+interval '2 days',0)->>'id')::uuid;
 PERFORM public.institution_demo(sc,NULL,NULL,NULL,second_id,'book',s2,NULL,NULL,NULL,0);
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,second_id,'declined','Fixture declined');
 PERFORM pg_temp.ok105('Decline cancels booking',EXISTS(SELECT FROM public.institution_demos WHERE id=s2 AND state='cancelled'));
 FOREACH tab IN ARRAY ARRAY['public.institution_demos','public.institution_demo_jobs'] LOOP
  PERFORM pg_temp.ok105(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok105(tab||' private '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOR fn IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN
 ('institution_demo','institution_demo_worker','demo_allowed','demo_queue','demo_application_state') LOOP
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok105(fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend' AND fn LIKE '%institution_demo%(%' AND fn NOT LIKE '%demo_queue%'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase105 ORDER BY n;
ROLLBACK;

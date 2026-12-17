-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase104(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok104(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase104(test_name,result) VALUES(label,'PASS');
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
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid,'Partnership fixture',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier) VALUES(uid,'super_admin');
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(h,uid,0,now()+interval '5 minutes');
 application:=(public.institution_apply(sc,addr,info,token1)->>'id')::uuid;
 PERFORM pg_temp.ok104('Application starts unverified',EXISTS(SELECT FROM public.institution_applications WHERE id=application AND state='unverified'));
 PERFORM pg_temp.ok104('No early notice',public.institution_mail(sc,NULL,NULL,NULL)='{}'::jsonb);
 PERFORM pg_temp.ok104('Unverified hidden',public.institution_review(sc,uid,0,h,'pending',0,NULL,NULL,NULL)->'items'='[]'::jsonb);
 denied:=false;
 BEGIN PERFORM public.institution_apply(sc,addr,info,token2);EXCEPTION WHEN SQLSTATE 'P0429' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Resend cooldown',denied);
 denied:=false;
 BEGIN PERFORM public.institution_verify(sc||'x',token1);EXCEPTION WHEN SQLSTATE 'P0404' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Scope bound verification',denied);
 v:=public.institution_verify(sc,token1);
 PERFORM pg_temp.ok104('Demo request retained',v->>'demo'='true');
 PERFORM pg_temp.ok104('Single use digest cleared',EXISTS(SELECT FROM public.institution_applications WHERE id=application AND digest IS NULL AND state='pending'));
 denied:=false;
 BEGIN PERFORM public.institution_verify(sc,token1);EXCEPTION WHEN SQLSTATE 'P0404' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Replay denied',denied);
 PERFORM pg_temp.ok104('Admin alerted',EXISTS(SELECT FROM public.institution_notices WHERE application_id=application AND kind='review' AND admin_id=uid));
 PERFORM pg_temp.ok104('Receipt queued',EXISTS(SELECT FROM public.institution_notices WHERE application_id=application AND kind='receipt'));
 PERFORM pg_temp.ok104('Worker isolation',public.institution_mail(sc||'x',NULL,NULL,NULL)='{}'::jsonb);
 j:=public.institution_mail(sc,NULL,NULL,NULL);
 PERFORM pg_temp.ok104('Job lease issued',j->>'lease' IS NOT NULL);
 PERFORM pg_temp.ok104('Stale lease rejected',public.institution_mail(sc,(j->>'id')::uuid,gen_random_uuid(),true)->>'updated'='false');
 PERFORM pg_temp.ok104('Worker can finish',public.institution_mail(sc,(j->>'id')::uuid,(j->>'lease')::uuid,true)->>'updated'='true');
 PERFORM pg_temp.ok104('Lease cannot finish twice',public.institution_mail(sc,(j->>'id')::uuid,(j->>'lease')::uuid,true)->>'updated'='false');
 denied:=false;
 BEGIN PERFORM public.institution_review(sc,uid,0,token1,'pending',0,NULL,NULL,NULL);EXCEPTION WHEN SQLSTATE '42501' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Missing MFA session denied',denied);
 v:=public.institution_review(sc,uid,0,h,'pending',0,NULL,NULL,NULL);
 PERFORM pg_temp.ok104('Verified admin queue',v#>>'{items,0,email}'=addr AND NOT ((v#>'{items,0}')?'digest'));
 UPDATE public.institution_applications SET created_at=now()-interval '2 minutes' WHERE id=application;
 PERFORM public.institution_apply(sc,addr,info,token2);
 PERFORM pg_temp.ok104('Duplicate preserves first request',public.institution_verify(sc,token2)->>'existing'='true');
 denied:=false;
 BEGIN PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'approved',' ');EXCEPTION WHEN SQLSTATE '22023' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Review note required',denied);
 denied:=false;
 BEGIN PERFORM public.institution_review(sc||'x',uid,0,h,NULL,NULL,application,'approved','Checked');EXCEPTION WHEN SQLSTATE 'P0409' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Wrong decision scope denied',denied);
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'approved','Checked');
 PERFORM pg_temp.ok104('Reviewer recorded',EXISTS(SELECT FROM public.institution_applications WHERE id=application AND reviewer=uid AND state='approved' AND decided_at IS NOT NULL));
 PERFORM pg_temp.ok104('Approval email queued',EXISTS(SELECT FROM public.institution_notices WHERE application_id=application AND kind='approved'));
 denied:=false;
 BEGIN PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'declined','Stale');EXCEPTION WHEN SQLSTATE 'P0409' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Decision final',denied);
 second_id:=(public.institution_apply(sc,'other-'||addr,info,token3)->>'id')::uuid;
 UPDATE public.institution_applications SET created_at=now()-interval '31 minutes' WHERE id=second_id;
 denied:=false;
 BEGIN PERFORM public.institution_verify(sc,token3);EXCEPTION WHEN SQLSTATE 'P0404' THEN denied:=true;END;
 PERFORM pg_temp.ok104('Expired link rejected',denied);
 UPDATE public.institution_applications SET created_at=now() WHERE id=second_id;
 PERFORM public.institution_verify(sc,token3);
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,second_id,'declined','Insufficient information');
 PERFORM pg_temp.ok104('Decline email queued',EXISTS(SELECT FROM public.institution_notices WHERE application_id=second_id AND kind='declined'));
 PERFORM pg_temp.ok104('No personal registration',NOT EXISTS(SELECT FROM public.users WHERE email=addr));
 FOREACH tab IN ARRAY ARRAY['public.institution_applications','public.institution_notices'] LOOP
  PERFORM pg_temp.ok104(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok104(tab||' restricted / '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE'));
  END LOOP;
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['institution_apply','institution_verify','institution_review','institution_mail'] LOOP
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok104(fn||' / '||r,has_function_privilege(r,('public.'||fn)::regproc,'EXECUTE')=(r='tulinkup_backend'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase104 ORDER BY n;
ROLLBACK;

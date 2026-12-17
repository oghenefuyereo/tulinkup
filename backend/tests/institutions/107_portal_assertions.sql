-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase107(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok107(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase107(test_name,result) VALUES(label,'PASS');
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
 school bigint:=uid+30; other bigint:=uid+31;
 domain_name text:='school-'||gen_random_uuid()::text||'.invalid';
 post_key uuid; volunteer uuid:=gen_random_uuid(); session_key text:=repeat('c',63)||'d';
 challenge_id uuid; staff_key uuid; primary_key uuid;
 profile jsonb:='{"authorized":true,"name":"Campus","summary":"A verified college","color":"#223344"}';
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid,'Partnership fixture',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier) VALUES(uid,'super_admin');
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(h,uid,0,now()+interval '5 minutes');
 addr:='contact@'||domain_name;
 info:=jsonb_set(info,'{website}',to_jsonb('https://'||domain_name));
 application:=(public.institution_apply(sc,addr,info,token1)->>'id')::uuid;
 PERFORM public.institution_verify(sc,token1);
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'approved','Test authority');
 PERFORM public.institution_setup(sc,uid,0,h,application,0,'invite',jsonb_build_object('digest',token1));
 PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',profile||jsonb_build_object('digest',token1));
 v:=jsonb_build_object('email',addr,'domain',domain_name);
 PERFORM pg_temp.ok107('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok107('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok107('Login address bound',public.institution_portal(sc,'request',token2,v)->>'to'=addr);
 PERFORM pg_temp.ok107('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token1));
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok107('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok107('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok107('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok107('Unlinked roster denied',true); END;
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (school,'Fixture School','fixture-'||school,'CA','college'),(other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(school,'students.'||domain_name),(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok107('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok107('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok107('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid+1,'Test Member',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0),
 (uid+2,'Test Outsider',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+1,school,'student',token1,'students.'||domain_name,now()),(uid+2,other,'student',token2,'other-'||domain_name,now());
 v:=public.institution_portal(sc,'students',token3,'{}');
 PERFORM pg_temp.ok107('Roster isolated',jsonb_array_length(v->'items')=1 AND v#>>'{items,0,full_name}'='Test Member');
 PERFORM pg_temp.ok107('No school email or digest',position('email' in v::text)=0 AND position(token1 in v::text)=0);
 PERFORM public.institution_portal(sc,'publish',token3,'{"title":"Welcome","body":"Welcome to campus"}');
 SELECT id INTO post_key FROM public.institution_board WHERE application_id=application;
 PERFORM public.institution_portal(sc,'publish',token3,jsonb_build_object('title','Meet us','body','North Hall','starts',now()+interval '1 day'));
 PERFORM pg_temp.ok107('Announcement and event visible',jsonb_array_length(public.institution_feed(sc,uid+1)->'items')=2);
 PERFORM pg_temp.ok107('Other campus cannot read posts',jsonb_array_length(public.institution_feed(sc,uid+2)->'items')=0);
 PERFORM public.institution_portal(sc,'pause',token3,jsonb_build_object('student',uid+1,'paused',true));
 PERFORM pg_temp.ok107('Delivery paused',jsonb_array_length(public.institution_feed(sc,uid+1)->'items')=0);
 PERFORM public.institution_portal(sc,'pause',token3,jsonb_build_object('student',uid+1,'paused',false));
 PERFORM public.institution_portal(sc,'remove',token3,jsonb_build_object('id',post_key));
 PERFORM pg_temp.ok107('Resume and remove',jsonb_array_length(public.institution_feed(sc,uid+1)->'items')=1);
 INSERT INTO public.campus_volunteer_applications(application_id,user_id,institution_id,topic_type,topic_name,experience_summary,completed_course_confirmed,free_of_charge,guidelines_version)
 VALUES(volunteer,uid+1,school,'subject','Mathematics','Test experience in this subject',true,true,'fixture');
 PERFORM public.institution_portal(sc,'review',token3,jsonb_build_object('id',volunteer,'decision','approved'));
 PERFORM pg_temp.ok107('School decision recorded',public.institution_review_label(sc,volunteer)='approved');
 PERFORM pg_temp.ok107('Final platform review retained',EXISTS(SELECT FROM public.campus_volunteer_applications WHERE application_id=volunteer AND status='pending'));
 PERFORM public.institution_portal(sc,'profile',token3,'{"summary":"A new description","color":"#334455","version":4}');
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok107('Profile update',v->>'version'='5' AND v->>'summary'='A new description');
 PERFORM pg_temp.ok107('Dashboard counts',v->>'students'='1' AND v->>'pending'='1');
 PERFORM public.institution_portal(sc,'invite',token3,jsonb_build_object('email','staff@'||domain_name,'digest',token1));
 PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',jsonb_build_object('digest',token1,'authorized',true));
 SELECT id INTO staff_key FROM public.institution_staff WHERE application_id=application AND NOT is_primary;
 INSERT INTO public.institution_sessions(digest,staff_id,purpose,expires_at) VALUES(session_key,staff_key,'session',now()+interval '10 minutes');
 BEGIN
  PERFORM public.institution_portal(sc,'profile',session_key,'{"summary":"Unauthorized change","color":"#123456","version":7}');
  RAISE EXCEPTION 'Secondary wrote profile';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok107('Secondary cannot edit profile',true); END;
 PERFORM public.institution_portal(sc,'revoke',token3,jsonb_build_object('id',staff_key));
 PERFORM pg_temp.ok107('Revoke ends session',NOT EXISTS(SELECT FROM public.institution_sessions WHERE digest=session_key));
 PERFORM public.institution_setup(sc,uid,0,h,application,8,'suspend','{"reason":"Fixture pause"}');
 PERFORM pg_temp.ok107('Suspension invalidates sessions',NOT EXISTS(SELECT FROM public.institution_sessions WHERE digest=token3));
 PERFORM pg_temp.ok107('Suspended campus hides posts',jsonb_array_length(public.institution_feed(sc,uid+1)->'items')=0);
 FOREACH tab IN ARRAY ARRAY['institution_sessions','institution_connections','institution_board','institution_directory','institution_reviews'] LOOP
  PERFORM pg_temp.ok107(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok107(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['institution_portal(text,text,text,jsonb)','institution_feed(text,bigint)','institution_review_label(text,uuid)','institution_link(text,bigint,integer,text,uuid,text,bigint)','institution_matches(uuid,bigint)','institution_close_sessions()'] LOOP
   PERFORM pg_temp.ok107(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend' AND fn NOT LIKE '%matches%' AND fn NOT LIKE '%close_sessions%'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase107 ORDER BY n;
ROLLBACK;

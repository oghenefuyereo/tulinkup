-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase108(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok108(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase108(test_name,result) VALUES(label,'PASS');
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
 profile:=jsonb_set(profile,'{name}',to_jsonb('Campus '||uid::text));
 addr:='contact@'||domain_name;
 info:=jsonb_set(info,'{website}',to_jsonb('https://'||domain_name));
 application:=(public.institution_apply(sc,addr,info,token1)->>'id')::uuid;
 PERFORM public.institution_verify(sc,token1);
 PERFORM public.institution_review(sc,uid,0,h,NULL,NULL,application,'approved','Test authority');
 PERFORM public.institution_setup(sc,uid,0,h,application,0,'invite',jsonb_build_object('digest',token1));
 PERFORM public.institution_setup(sc,NULL,NULL,NULL,NULL,NULL,'accept',profile||jsonb_build_object('digest',token1));
 v:=jsonb_build_object('email',addr,'domain',domain_name);
 PERFORM pg_temp.ok108('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok108('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok108('Login address bound',public.institution_portal(sc,'request',token2,v)->>'to'=addr);
 PERFORM pg_temp.ok108('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token1));
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok108('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok108('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok108('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok108('Unlinked roster denied',true); END;
 BEGIN
  PERFORM public.partner_directory(sc,uid,0,h,application,'bad-'||domain_name,'CA');RAISE EXCEPTION 'Invalid school';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok108('Unrelated domain refused',true);END;
 v:=public.partner_directory(sc,uid,0,h,application,'students.'||domain_name,'CA');
 school:=(v->>'id')::bigint;
 PERFORM pg_temp.ok108('Directory creation grants no access',school IS NOT NULL AND NOT EXISTS(SELECT FROM public.institution_connections WHERE application_id=application));
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok108('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok108('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok108('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid+1,'Test Member',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0),
 (uid+2,'Test Outsider',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+1,school,'student',token1,'students.'||domain_name,now()),(uid+2,other,'student',token2,'other-'||domain_name,now());
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid+3,'Test Peer',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+3,school,'student',token3,'students.'||domain_name,now());
 j:=jsonb_build_object('campus',school::text);
 v:=public.partner_student(sc,uid+1,'resolve',jsonb_build_object('domain','students.'||domain_name));
 PERFORM pg_temp.ok108('Exact school match',v#>>'{match,id}'=school::text AND v#>>'{match,partner}'='true');
 PERFORM pg_temp.ok108('Lookalike rejected',public.partner_student(sc,uid+1,'resolve',jsonb_build_object('domain','bad.students.'||domain_name))->'match'='null'::jsonb);
 PERFORM pg_temp.ok108('Other environment hides badge',public.partner_student(sc||'x',uid+1,'partners','{}')->'items'='[]'::jsonb);
 PERFORM pg_temp.ok108('Linked badge',public.partner_student(sc,uid+1,'partners','{}')#>>'{items,0,id}'=school::text);
 BEGIN
  PERFORM public.partner_student(sc,uid+2,'hub',j);RAISE EXCEPTION 'Outsider';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok108('Campus isolation',true);END;
 BEGIN
  PERFORM public.partner_manage(sc,'resources',token1,'{}');RAISE EXCEPTION 'Bad session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok108('No staff session',true);END;
 PERFORM public.partner_manage(sc,'resource',token3,'{"title":"Library","url":"https://school.edu/library"}');
 v:=public.partner_student(sc,uid+1,'hub',j);
 PERFORM pg_temp.ok108('Resource visible',v#>>'{resources,0,title}'='Library');
 PERFORM public.partner_manage(sc,'unlist',token3,jsonb_build_object('id',v#>>'{resources,0,id}'));
 PERFORM pg_temp.ok108('Resource removed',public.partner_manage(sc,'resources',token3,'{}')->'items'='[]'::jsonb);
 PERFORM public.partner_student(sc,uid+1,'ask',j||'{"question":"Private question","consent":false}'::jsonb);
 v:=public.partner_manage(sc,'questions',token3,'{}')#>'{items,0}';
 post_key:=(v->>'id')::uuid;
 PERFORM pg_temp.ok108('Staff inbox hides identity',post_key IS NOT NULL AND NOT (v ?| ARRAY['email','student_id','full_name']));
 BEGIN
  PERFORM public.partner_manage(sc,'answer',token3,jsonb_build_object('id',post_key,'answer','Reply','shared',true));RAISE EXCEPTION 'Consent bypass';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok108('Consent enforced',true);END;
 PERFORM public.partner_manage(sc,'answer',token3,jsonb_build_object('id',post_key,'answer','Reply','shared',false));
 PERFORM pg_temp.ok108('Author sees answer',public.partner_student(sc,uid+1,'hub',j)#>>'{items,0,answer}'='Reply');
 PERFORM pg_temp.ok108('Peer cannot see answer',public.partner_student(sc,uid+3,'hub',j)->'items'='[]'::jsonb);
 PERFORM public.partner_student(sc,uid+1,'ask',j||'{"question":"Campus question","consent":true}'::jsonb);
 PERFORM pg_temp.ok108('Consent alone private',public.partner_student(sc,uid+3,'hub',j)->'items'='[]'::jsonb);
 SELECT id INTO post_key FROM public.campus_partner_questions WHERE owner_id=application AND consent;
 PERFORM public.partner_manage(sc,'answer',token3,jsonb_build_object('id',post_key,'answer','Student desk','shared',true));
 v:=public.partner_student(sc,uid+3,'hub',j)#>'{items,0}';
 PERFORM pg_temp.ok108('Shared without author',v->>'answer'='Student desk' AND v->>'mine'='false' AND NOT (v ? 'student_id'));
 BEGIN
  PERFORM public.partner_student(sc,uid+3,'withdraw',j||jsonb_build_object('id',post_key));RAISE EXCEPTION 'Peer withdrawal';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok108('Peer withdrawal denied',true);END;
 PERFORM public.partner_manage(sc,'hide',token3,jsonb_build_object('id',post_key));
 PERFORM pg_temp.ok108('Staff can hide',public.partner_student(sc,uid+3,'hub',j)->'items'='[]'::jsonb);
 PERFORM public.partner_student(sc,uid+1,'withdraw',j||jsonb_build_object('id',post_key));
 PERFORM pg_temp.ok108('Student withdrawal',jsonb_array_length(public.partner_manage(sc,'questions',token3,'{}')->'items')=1);
 FOR i IN 1..3 LOOP
  PERFORM public.partner_student(sc,uid+1,'ask',j||'{"question":"Another request","consent":false}'::jsonb);
 END LOOP;
 BEGIN
  PERFORM public.partner_student(sc,uid+1,'ask',j||'{"question":"Over limit","consent":false}'::jsonb);RAISE EXCEPTION 'Limit';
 EXCEPTION WHEN SQLSTATE 'P0429' THEN PERFORM pg_temp.ok108('Withdrawals still count',true);END;
 PERFORM public.partner_student(sc,uid+3,'ask',j||'{"question":"Before leaving","consent":false}'::jsonb);
 UPDATE public.campus_memberships SET status='left',left_at=now() WHERE user_id=uid+3 AND institution_id=school;
 PERFORM pg_temp.ok108('Leaving retires questions',NOT EXISTS(SELECT FROM public.campus_partner_questions WHERE owner_id=application AND student_id=uid+3 AND removed_at IS NULL));
 PERFORM public.partner_manage(sc,'resource',token3,'{"title":"Desk","url":"https://school.edu/desk"}');
 PERFORM public.institution_link(sc,uid,0,h,application,'unlink',school);
 PERFORM pg_temp.ok108('Disconnect retires questions',NOT EXISTS(SELECT FROM public.campus_partner_questions WHERE owner_id=application AND removed_at IS NULL));
 PERFORM pg_temp.ok108('Disconnect retires resources',NOT EXISTS(SELECT FROM public.campus_partner_resources WHERE owner_id=application AND removed_at IS NULL));
 FOREACH tab IN ARRAY ARRAY['campus_partner_questions','campus_partner_resources'] LOOP
  PERFORM pg_temp.ok108(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok108(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['partner_student(text,bigint,text,jsonb)','partner_directory(text,bigint,integer,text,uuid,text,text)','partner_manage(text,text,text,jsonb)','partner_content_retire()'] LOOP
   PERFORM pg_temp.ok108(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend' AND fn<>'partner_content_retire()'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase108 ORDER BY n;
ROLLBACK;

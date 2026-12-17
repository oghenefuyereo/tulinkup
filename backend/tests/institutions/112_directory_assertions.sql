-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase112(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok112(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase112(test_name,result) VALUES(label,'PASS');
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
 args jsonb; entry jsonb; pref jsonb; application uuid; second_id uuid; v jsonb; j jsonb; r text; tab text; fn text; denied boolean;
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
 PERFORM pg_temp.ok112('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok112('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok112('Login address bound',public.institution_portal(sc,'request',token2,v)->>'to'=addr);
 PERFORM pg_temp.ok112('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token1));
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok112('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok112('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok112('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Unlinked roster denied',true); END;
 BEGIN
  PERFORM public.partner_directory(sc,uid,0,h,application,'bad-'||domain_name,'CA');RAISE EXCEPTION 'Invalid school';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok112('Unrelated domain refused',true);END;
 v:=public.partner_directory(sc,uid,0,h,application,'students.'||domain_name,'CA');
 school:=(v->>'id')::bigint;
 PERFORM pg_temp.ok112('Directory creation grants no access',school IS NOT NULL AND NOT EXISTS(SELECT FROM public.institution_connections WHERE application_id=application));
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok112('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok112('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid+1,'Test Member',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0),
 (uid+2,'Test Outsider',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+1,school,'student',token1,'students.'||domain_name,now()),(uid+2,other,'student',token2,'other-'||domain_name,now());
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid+3,'Test Peer',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+3,school,'student',token3,'students.'||domain_name,now());
 PERFORM pg_temp.ok112('Default closed',public.sponsored_school(sc,'sponsored',token3,'{}')->>'enabled'='false');
 BEGIN
  PERFORM public.sponsored_admin(sc,uid,0,token1,application,'enable',school);RAISE EXCEPTION 'Invalid session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok112('Sponsor MFA',true); END;
 BEGIN
  PERFORM public.sponsored_admin(sc,uid,0,h,application,'enable',other);RAISE EXCEPTION 'Wrong school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('No unrelated authorization',true); END;
 v:=public.sponsored_admin(sc,uid,0,h,application,'enable',school);
 PERFORM pg_temp.ok112('Admin authorization',v->>'sponsored'='true');
 v:=public.sponsored_school(sc,'sponsored',token3,'{}');
 j:=jsonb_build_object('intake',v->>'intake');
 PERFORM pg_temp.ok112('Authorization alone closed',v->>'accepting'='false');
 PERFORM public.sponsored_school(sc,'openSponsored',token3,j||'{"terms":"Design tutoring, paid directly by the school."}'::jsonb);
 v:=public.sponsored_student(sc,uid+1,'opportunities','{}');
 PERFORM pg_temp.ok112('Member sees program',v#>>'{items,0,id}'=j->>'intake');
 PERFORM pg_temp.ok112('Wrong scope hidden',public.sponsored_student(sc||'x',uid+1,'opportunities','{}')->'items'='[]'::jsonb);
 PERFORM pg_temp.ok112('Other school hidden',public.sponsored_student(sc,uid+2,'opportunities','{}')->'items'='[]'::jsonb);
 v:=j||'{"subject":"Design","experience":"Prior experience","consent":true}'::jsonb;
 BEGIN
  PERFORM public.sponsored_student(sc,uid+2,'applySponsored',v);RAISE EXCEPTION 'Other school';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok112('No cross campus submission',true);END;
 BEGIN
  PERFORM public.sponsored_student(sc,uid+1,'applySponsored',v-'consent');RAISE EXCEPTION 'Consent';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Consent required',true);END;
 PERFORM public.sponsored_student(sc,uid+1,'applySponsored',v);
 BEGIN
  PERFORM public.sponsored_student(sc,uid+1,'applySponsored',v);RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Duplicate denied',true); END;
 PERFORM pg_temp.ok112('Pending status',public.sponsored_student(sc,uid+1,'opportunities','{}')#>>'{items,0,status}'='pending');
 PERFORM pg_temp.ok112('Private from peers',public.sponsored_student(sc,uid+3,'opportunities','{}')#>>'{items,0,status}' IS NULL);
 PERFORM public.sponsored_school(sc,'pauseSponsored',token3,j);
 BEGIN
  PERFORM public.sponsored_student(sc,uid+3,'applySponsored',v);RAISE EXCEPTION 'Closed intake';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Pause enforced',true);END;
 PERFORM public.sponsored_school(sc,'openSponsored',token3,j||'{"terms":"Design tutoring, paid directly by the school."}'::jsonb);
 v:=public.sponsored_school(sc,'sponsored',token3,'{}')#>'{items,0}';
 PERFORM pg_temp.ok112('Primary review excludes email',v->>'full_name'='Test Member' AND NOT (v ? 'email'));
 v:=j||jsonb_build_object('id',v->>'id','decision','shortlisted');
 PERFORM public.sponsored_school(sc,'decideSponsored',token3,v);
 PERFORM pg_temp.ok112('Shortlist visible',public.sponsored_student(sc,uid+1,'opportunities','{}')#>>'{items,0,status}'='shortlisted');
 BEGIN
  PERFORM public.sponsored_school(sc,'decideSponsored',token3,v);RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok112('Stale review denied',true);END;
 args:=jsonb_build_object('campus',school::text,'search','','offset',0);
 PERFORM pg_temp.ok112('Shortlisting does not list',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 v:=(v-'decision')||jsonb_build_object('subject','Design DES101','url','https://tutors.'||domain_name||'/support');
 BEGIN
  PERFORM public.sponsored_school_listing(sc,'confirmTutor',token3,v||'{"url":"https://wrong.invalid/tutoring"}'::jsonb);
  RAISE EXCEPTION 'External site';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok112('Unrelated domain rejected',true); END;
 PERFORM public.sponsored_school_listing(sc,'confirmTutor',token3,v);
 entry:=public.sponsored_school_listing(sc,'sponsored',token3,'{}')#>'{items,0,listing}';
 PERFORM pg_temp.ok112('School confirms privately',entry->>'visible'='false');
 PERFORM pg_temp.ok112('Private until opt in',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 PERFORM pg_temp.ok112('Applicant sees confirmation',public.sponsored_student_listing(sc,uid+1,'opportunities','{}')#>>'{items,0,listing,id}'=entry->>'id');
 pref:=jsonb_build_object('listing',entry->>'id','visible',true);
 BEGIN
  PERFORM public.sponsored_student_listing(sc,uid+3,'visibility',pref); RAISE EXCEPTION 'Peer publishing';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok112('Peer cannot publish',true);END;
 PERFORM public.sponsored_student_listing(sc,uid+1,'visibility',pref);
 entry:=public.sponsored_student_listing(sc,uid+3,'directory',args)#>'{items,0}';
 PERFORM pg_temp.ok112('Peer sees campus tutor',entry->>'name'='Test Member' AND entry->>'subject'='Design DES101' AND entry->>'mine'='false');
 PERFORM pg_temp.ok112('Minimal directory fields',entry-ARRAY['id','name','subject','url','mine']='{}'::jsonb);
 PERFORM pg_temp.ok112('Self identified',public.sponsored_student_listing(sc,uid+1,'directory',args)#>>'{items,0,mine}'='true');
 PERFORM pg_temp.ok112('Course search',jsonb_array_length(public.sponsored_student_listing(sc,uid+3,'directory',args||'{"search":"des101"}'::jsonb)->'items')=1);
 PERFORM pg_temp.ok112('Literal search',public.sponsored_student_listing(sc,uid+3,'directory',args||'{"search":"%"}'::jsonb)->'items'='[]'::jsonb);
 PERFORM pg_temp.ok112('Scope isolated',public.sponsored_student_listing(sc||'x',uid+3,'directory',args)->'items'='[]'::jsonb);
 BEGIN
  PERFORM public.sponsored_student_listing(sc,uid+2,'directory',args);RAISE EXCEPTION 'Outsider';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok112('Campus isolation',true); END;
 INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(uid+1,uid+3);
 PERFORM pg_temp.ok112('Blocked peer hidden',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 DELETE FROM public.user_blocks WHERE blocker_id=uid+1 AND blocked_id=uid+3;
 PERFORM public.sponsored_student_listing(sc,uid+1,'visibility',pref||'{"visible":false}'::jsonb);
 PERFORM pg_temp.ok112('Tutor hides listing',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 PERFORM public.sponsored_student_listing(sc,uid+1,'visibility',pref);
 PERFORM public.sponsored_school_listing(sc,'removeTutor',token3,v||pref);
 PERFORM pg_temp.ok112('Removal hides tutor',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 PERFORM public.sponsored_school_listing(sc,'confirmTutor',token3,v);
 BEGIN
  PERFORM public.sponsored_student_listing(sc,uid+1,'visibility',pref); RAISE EXCEPTION 'Stale opt in';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok112('Reconfirmation needs new consent',true); END;
 entry:=public.sponsored_student_listing(sc,uid+1,'opportunities','{}')#>'{items,0,listing}';
 PERFORM public.sponsored_student_listing(sc,uid+1,'visibility',jsonb_build_object('listing',entry->>'id','visible',true));
 PERFORM public.sponsored_student(sc,uid+1,'withdrawSponsored',j);
 PERFORM pg_temp.ok112('Withdrawal hides directory entry',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 PERFORM pg_temp.ok112('Withdrawal hidden',public.sponsored_school(sc,'sponsored',token3,'{}')->'items'='[]'::jsonb);
 PERFORM public.sponsored_student(sc,uid+3,'applySponsored',j||'{"subject":"Design","experience":"Prior experience","consent":true}'::jsonb);
 UPDATE public.campus_memberships SET status='left',left_at=now() WHERE user_id=uid+3 AND institution_id=school;
 PERFORM pg_temp.ok112('Leaving withdraws',EXISTS(SELECT FROM public.sponsored_applications WHERE student=uid+3 AND status='withdrawn'));
 PERFORM public.sponsored_admin(sc,uid,0,h,application,'disable',school);
 PERFORM pg_temp.ok112('Revocation hides intake',public.sponsored_student(sc,uid+1,'opportunities','{}')->'items'='[]'::jsonb);
 PERFORM public.sponsored_admin(sc,uid,0,h,application,'enable',school);
 PERFORM public.institution_link(sc,uid,0,h,application,'unlink',school);
 PERFORM pg_temp.ok112('Disconnect ends intake',NOT EXISTS(SELECT FROM public.sponsored_intakes si WHERE si.school=application AND revoked_at IS NULL));
 FOREACH tab IN ARRAY ARRAY['sponsored_listings'] LOOP
  PERFORM pg_temp.ok112(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok112(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['sponsored_student_listing(text,bigint,text,jsonb)','sponsored_school_listing(text,text,text,jsonb)'] LOOP
   PERFORM pg_temp.ok112(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase112 ORDER BY n;
ROLLBACK;

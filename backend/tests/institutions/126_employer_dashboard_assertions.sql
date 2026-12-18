-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase126(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok126(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase126(test_name,result) VALUES(label,'PASS');
END;
$$;
DO $$
DECLARE
 safety jsonb;review_data jsonb;chat_args jsonb; call_args jsonb; room_test jsonb;
 alert_key uuid; digest_data jsonb; edit_data jsonb; saved_filter jsonb;
 webjob jsonb; webbrand jsonb; webout jsonb;
 reset_key text; prior_session text; ticket_key text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 step_test bigint:=floor(extract(epoch from clock_timestamp())/30);
 pw_test text:='s1:'||repeat('1',32)||':'||repeat('2',128);login_data jsonb;
 dk uuid:=gen_random_uuid(); dk2 uuid:=gen_random_uuid(); dp jsonb; ref jsonb;
 org_key uuid; payload jsonb; req uuid:=gen_random_uuid(); req2 uuid:=gen_random_uuid();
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
 PERFORM pg_temp.ok126('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok126('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok126('Login address bound',public.institution_portal(sc,'request',token2,v-'domain')->>'to'=addr);
 PERFORM pg_temp.ok126('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
  RAISE EXCEPTION 'Old login bypass';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Link alone denied',true); END;
 login_data:=public.institution_auth(sc,'link',token2,'{}');
 PERFORM pg_temp.ok126('First login requires setup',login_data->>'setup'='true');
 staff_key:=(login_data->>'staff')::uuid;
 login_data:=jsonb_build_object('ticket',ticket_key,'staff',staff_key,'pw',pw_test,'sealed',repeat('x',64),'newBackup',repeat('a',64));
 PERFORM public.institution_auth(sc,'begin',token2,login_data);
 BEGIN
  PERFORM public.institution_auth(sc,'begin',token2,login_data);
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc,'overview',ticket_key,'{}');
  RAISE EXCEPTION 'Ticket granted access';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Pending factor isolated',true); END;
 BEGIN
  PERFORM public.institution_auth(sc||'x','attempt',ticket_key,'{}');
  RAISE EXCEPTION 'Wrong scope';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Factor scope',true); END;
 BEGIN
  PERFORM public.institution_auth(sc,'finish',ticket_key,jsonb_build_object('next',token3,'step',step_test));
  RAISE EXCEPTION 'Missing attempt';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('No early finish',true); END;
 PERFORM public.institution_auth(sc,'attempt',ticket_key,'{}');
 PERFORM public.institution_auth(sc,'finish',ticket_key,jsonb_build_object('next',token3,'step',step_test,'remember',true));
 PERFORM pg_temp.ok126('Remembered verified session',EXISTS(SELECT FROM public.institution_sessions WHERE digest=token3 AND expires_at>now()+interval '6 days'));
 PERFORM pg_temp.ok126('Ticket consumed',NOT EXISTS(SELECT FROM public.institution_sessions WHERE digest=ticket_key));
 PERFORM pg_temp.ok126('Password lookup by email',public.institution_auth(sc,'lookup',token1,jsonb_build_object('email',addr,'source',token1))->>'pw'=pw_test);
 PERFORM pg_temp.ok126('Wrong domain hidden',public.institution_auth(sc,'lookup',token1,jsonb_build_object('email',addr,'domain','other.invalid','source',token1))->>'pw' IS NULL);
 BEGIN
  PERFORM public.institution_auth(sc,'password',token1,jsonb_build_object('email',addr,'ticket',ticket_key,'pw','wrong'));
  RAISE EXCEPTION 'Password bypass';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Wrong password denied',true); END;
 PERFORM public.institution_auth(sc,'password',token1,jsonb_build_object('email',addr,'ticket',ticket_key,'pw',pw_test));
 PERFORM public.institution_auth(sc,'attempt',ticket_key,'{}');
 BEGIN
  PERFORM public.institution_auth(sc,'finish',ticket_key,jsonb_build_object('next',token1,'step',step_test));
  RAISE EXCEPTION 'Code reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Repeated time step denied',true); END;
 FOR i IN 1..4 LOOP PERFORM public.institution_auth(sc,'attempt',ticket_key,'{}'); END LOOP;
 PERFORM pg_temp.ok126('Factor attempt limit',public.institution_auth(sc,'attempt',ticket_key,'{}')->>'limited'='true');
 reset_key:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 UPDATE public.institution_sessions SET created_at=now()-interval '3 minutes' WHERE staff_id=staff_key AND purpose='login';
 PERFORM public.institution_portal(sc,'request',reset_key,v);
 login_data:=login_data||jsonb_build_object('backup',repeat('a',64),'newBackup',repeat('b',64),'sealed',repeat('y',64));
 BEGIN
  PERFORM public.institution_auth(sc,'begin',reset_key,login_data||jsonb_build_object('backup',repeat('e',64)));
  RAISE EXCEPTION 'Wrong backup accepted';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Wrong backup denied',true); END;
 PERFORM public.institution_auth(sc,'begin',reset_key,login_data);
 PERFORM pg_temp.ok126('Previous credential valid until confirmed',EXISTS(SELECT FROM public.institution_credentials WHERE staff_id=staff_key AND backup=repeat('a',64)));
 PERFORM public.institution_auth(sc,'attempt',ticket_key,'{}');
 prior_session:=token3;token3:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 PERFORM public.institution_auth(sc,'finish',ticket_key,jsonb_build_object('next',token3,'step',step_test));
 PERFORM pg_temp.ok126('Recovery rotates authenticator and code',EXISTS(SELECT FROM public.institution_credentials WHERE staff_id=staff_key AND backup=repeat('b',64) AND sealed=repeat('y',64)));
 reset_key:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 UPDATE public.institution_sessions SET created_at=now()-interval '3 minutes' WHERE staff_id=staff_key AND purpose='login';
 PERFORM public.institution_portal(sc,'request',reset_key,v);
 BEGIN
  PERFORM public.institution_auth(sc,'begin',reset_key,login_data);
  RAISE EXCEPTION 'Old backup accepted';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Old recovery code denied',true); END;
 PERFORM pg_temp.ok126('Recovery revokes old session',NOT EXISTS(SELECT FROM public.institution_sessions WHERE digest=prior_session));
 PERFORM pg_temp.ok126('Credentials private',strpos(public.institution_portal(sc,'overview',token3,'{}')::text,pw_test)=0);
 PERFORM pg_temp.ok126('Credential RLS',(SELECT relrowsecurity FROM pg_class WHERE oid='public.institution_credentials'::regclass));
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  PERFORM pg_temp.ok126('Credentials restricted '||r,NOT has_table_privilege(r,'public.institution_credentials','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.institution_credentials','SELECT,INSERT,UPDATE,REFERENCES'));
  PERFORM pg_temp.ok126('Authentication RPC '||r,has_function_privilege(r,'public.institution_auth(text,text,text,jsonb)','EXECUTE')=(r='tulinkup_backend'));
  PERFORM pg_temp.ok126('Private reset trigger '||r,NOT has_function_privilege(r,'public.institution_forget_credentials()','EXECUTE'));
 END LOOP;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok126('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Unlinked roster denied',true); END;
 BEGIN
  PERFORM public.partner_directory(sc,uid,0,h,application,'bad-'||domain_name,'CA');RAISE EXCEPTION 'Invalid school';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok126('Unrelated domain refused',true);END;
 v:=public.partner_directory(sc,uid,0,h,application,'students.'||domain_name,'CA');
 school:=(v->>'id')::bigint;
 PERFORM pg_temp.ok126('Directory creation grants no access',school IS NOT NULL AND NOT EXISTS(SELECT FROM public.institution_connections WHERE application_id=application));
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok126('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid+1,'Test Member',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0),
 (uid+2,'Test Outsider',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+1,school,'student',token1,'students.'||domain_name,now()),(uid+2,other,'student',token2,'other-'||domain_name,now());
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid+3,'Test Peer',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+3,school,'student',token3,'students.'||domain_name,now());
 args:=jsonb_build_object('email','hr@company.example','hash',token1,'ip',token2);
 v:=public.hiring_api(sc,'employer',NULL,NULL,token1,'request',args);
 PERFORM pg_temp.ok126('Work email challenge',v->>'to'='hr@company.example');
 PERFORM pg_temp.ok126('Cooldown',public.hiring_api(sc,'employer',NULL,NULL,token2,'request',args)='{}');
 BEGIN
  PERFORM public.hiring_api(sc||'x','employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));RAISE EXCEPTION 'Wrong environment';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Login scope',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));RAISE EXCEPTION 'Replay';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('One time only',true);END;

 PERFORM pg_temp.ok126('Immediate workspace',public.hiring_api(sc,'employer',NULL,NULL,token2,'account','{}')->>'state'='new');
 dp:=jsonb_build_object('id',dk,'deadline',null,'info',jsonb_build_object('title','Designer','type','Internship','arrangement','Hybrid','description','','location','','pay',''));
 ref:=jsonb_build_object('id',dk,'revision',1);
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,NULL,'createDraft',dp);RAISE EXCEPTION 'Missing session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Unverified cannot draft',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'createDraft',dp);
 PERFORM pg_temp.ok126('Title only draft',public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}')#>>'{items,0,info,title}'='Designer');
 BEGIN
  PERFORM public.hiring_api(sc||'x','employer',NULL,NULL,token2,'drafts','{}');RAISE EXCEPTION 'Wrong environment';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Draft scope',true);END;
 UPDATE public.hiring_employers SET expires=now()-interval '2 days',until_at=now()-interval '1 hour' WHERE scope=sc AND session_hash=token2;
 PERFORM public.hiring_api(sc,'mail',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok126('Draft survives expired session cleanup',EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk));
 UPDATE public.hiring_employers SET until_at=now()+interval '1 hour' WHERE scope=sc AND session_hash=token2;
 j:='{"domain":"company.example","revision":1,"profile":{"name":"Design","representative":"Test rep","role":"Director","website":"https://company.example"}}';
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'register',j||'{"domain":"other.example"}');RAISE EXCEPTION 'Domain';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Email domain bound',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'register',j);

 dp:=dp||jsonb_build_object('deadline',now()+interval '7 days','info',jsonb_build_object('title','Designer','type','Internship','arrangement','Hybrid','description','Create graphic designs for our new product launch.','location','Toronto','pay','CAD 18/hour'));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'createDraft',dp||jsonb_build_object('id',dk2));
 FOREACH fn IN ARRAY ARRAY['brand','shareJob','saveBrand','jobs','network','candidates','resume','decision','publishDraft'] LOOP
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,fn,jsonb_build_object('id',dk2,'revision',1));RAISE EXCEPTION 'Pending access';
  EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Pending denied '||fn,true);END;
 END LOOP;
 PERFORM pg_temp.ok126('Pending drafts private',NOT EXISTS(SELECT FROM public.hiring_jobs WHERE id IN (dk,dk2)));
 payload:=jsonb_build_object('id',req,'deadline',now()+interval '10 days','info',jsonb_build_object('title','Graphic Design','location','Toronto','type','Internship','description','Work on projects'));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publish',payload);RAISE EXCEPTION 'Unapproved';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Pending cannot publish',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,token2,'employers','{}');RAISE EXCEPTION 'No MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('MFA required',true);END;
 v:=public.hiring_api(sc,'admin',uid,0,h,'employers','{}');
 org_key:=(v#>>'{items,0,id}')::uuid;
 PERFORM pg_temp.ok126('Admin list excludes digests',org_key IS NOT NULL AND strpos(v::text,token2)=0);
 j:=jsonb_build_object('id',org_key,'revision',2,'state','approved','note','Checked');
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',j);
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',j);RAISE EXCEPTION 'Stale approval';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Stale employer approval',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publish',payload);
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'publish',payload||jsonb_build_object('id',req2));
 webjob:=jsonb_build_object('id',req,'visible',true,'revision',1);
 webbrand:=jsonb_build_object('visible',true,'revision',1,'about','A company building tools for designers.','industry','Design','location','Ontario','image','replace','logo','UklGR'||repeat('a',60));
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob);RAISE EXCEPTION 'Default public';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Old jobs private',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob);RAISE EXCEPTION 'Private employer';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Profile opt in required',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'saveBrand',webbrand);
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'saveBrand',webbrand);RAISE EXCEPTION 'Stale brand';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Profile revision protected',true);END;
 webout:=public.hiring_api(sc,'web',NULL,NULL,NULL,'company',jsonb_build_object('id',org_key));
 PERFORM pg_temp.ok126('Company page starts with no jobs',webout->'items'='[]' AND webout#>>'{company,industry}'='Design');
 PERFORM pg_temp.ok126('Logo visible',public.hiring_api(sc,'web',NULL,NULL,NULL,'logo',jsonb_build_object('id',org_key))->>'logo'=webbrand->>'logo');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob||jsonb_build_object('id',req2));RAISE EXCEPTION 'Campus published';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Campus job cannot be public',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'job',jsonb_build_object('id',req2));RAISE EXCEPTION 'Campus leak';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Campus page private',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'detail',jsonb_build_object('id',req2));RAISE EXCEPTION 'Foreign student';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Other campus cannot read details',true);END;
 PERFORM pg_temp.ok126('Campus detail available to member',public.hiring_api(sc,'student',uid+1,NULL,NULL,'detail',jsonb_build_object('id',req2))->>'campus'='true');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob);
 webout:=public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob);
 PERFORM pg_temp.ok126('Public job content',webout#>>'{info,title}'='Graphic Design' AND webout#>>'{company,name}'='Design');
 PERFORM pg_temp.ok126('No private fields in public job',strpos(webout::text,'hr@')=0 AND strpos(webout::text,'Test rep')=0 AND NOT (webout ?| ARRAY['applicants','stage','saved','total','resume','session_hash']));
 PERFORM pg_temp.ok126('One public opening',jsonb_array_length(public.hiring_api(sc,'web',NULL,NULL,NULL,'company',jsonb_build_object('id',org_key))->'items')=1);
 BEGIN
  UPDATE public.hiring_jobs SET deadline=now()-interval '1 minute' WHERE id=req;
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob); RAISE EXCEPTION 'Expired job exposed';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Expired job unavailable',true);END;
 BEGIN
  PERFORM public.hiring_api(sc||'x','web',NULL,NULL,NULL,'job',webjob);RAISE EXCEPTION 'Outside scope';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Web scope isolated',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob);RAISE EXCEPTION 'Stale toggle';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Sharing revision protected',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'saveBrand',webbrand||'{"revision":2,"visible":false,"image":"remove"}');
 PERFORM pg_temp.ok126('Hiding profile removes sharing',NOT EXISTS(SELECT FROM public.hiring_jobs WHERE company=org_key AND web_visible));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'saveBrand',webbrand||'{"revision":3,"image":"keep"}');
 PERFORM pg_temp.ok126('Restoring profile does not share jobs',public.hiring_api(sc,'web',NULL,NULL,NULL,'company',jsonb_build_object('id',org_key))->'items'='[]');
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'logo',jsonb_build_object('id',org_key));RAISE EXCEPTION 'Logo leaked';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Removed logo unavailable',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob||'{"revision":3}');
 args:='{"query":"","filter":"all","page":0}';
 v:=public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args);
 PERFORM pg_temp.ok126('Campus and employer jobs visible',jsonb_array_length(v->'items')=2);
 PERFORM pg_temp.ok126('Public listing excludes staff contacts',strpos(v::text,'hr@')=0 AND strpos(v::text,'Test rep')=0);
 PERFORM pg_temp.ok126('Outsider sees company only',jsonb_array_length(public.hiring_api(sc,'student',uid+2,NULL,NULL,'browse',args)->'items')=1);
 PERFORM pg_temp.ok126('Environment isolation',public.hiring_api(sc||'x','student',uid+1,NULL,NULL,'browse',args)->'items'='[]');
 PERFORM pg_temp.ok126('Search filters',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"query":"absent"}')->'items'='[]');
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'partner',jsonb_build_object('id',org_key,'state','invite'));
 PERFORM pg_temp.ok126('Partner pending',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"campus"}')->'items')=1);
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'partner',jsonb_build_object('id',application,'state','accept'));
 PERFORM pg_temp.ok126('Accepted partner included',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"campus"}')->'items')=2);
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'save',jsonb_build_object('job',req,'saved',true));
 PERFORM pg_temp.ok126('Saved job private',public.hiring_api(sc,'student',uid+3,NULL,NULL,'browse',args||'{"filter":"saved"}')->'items'='[]');
 PERFORM pg_temp.ok126('Saved job present',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"saved"}')->'items')=1);
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'saveProfile','{"profile":{"skills":"Design"}}');
 j:=jsonb_build_object('job',req,'id',volunteer,'consent',true,'letter','Cover note','resume','cipher');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j||'{"consent":false}');RAISE EXCEPTION 'No consent';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Consent required',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'apply',j||jsonb_build_object('job',req2));RAISE EXCEPTION 'Outside';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Campus applications restricted',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j);
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j||jsonb_build_object('id',gen_random_uuid()));RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('One application per student and posting',true);END;
 PERFORM pg_temp.ok126('Peer cannot view application',public.hiring_api(sc,'student',uid+3,NULL,NULL,'mine',args)->'items'='[]');
 j:=j||'{"revision":1}';
 BEGIN
  PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'resume',j);RAISE EXCEPTION 'Foreign recruiter';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('School denied company resume',true);END;
 INSERT INTO public.hiring_employers(scope,email,session_hash,until_at,state) VALUES(sc,'foreign@other.example',token1,now()+interval '1 hour','approved');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'candidates',j);RAISE EXCEPTION 'Foreign employer';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Other employer denied',true);END;
 v:=public.hiring_api(sc,'employer',NULL,NULL,token2,'candidates',j);
 PERFORM pg_temp.ok126('Application snapshot excludes file',v#>>'{items,0,details,skills}'='Design' AND strpos(v::text,'cipher')=0);
 edit_data:=jsonb_build_object('id',req,'revision',4,'deadline',now()+interval '5 days','info',
  jsonb_build_object('title','Web Designer','type','Internship','arrangement','Remote','location','Toronto','description','Design and test beautiful digital experiences.','pay','CAD 25/hr'));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'editJob',edit_data);RAISE EXCEPTION 'Cross employer';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Other company cannot edit',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'editJob',edit_data);RAISE EXCEPTION 'Cross campus';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('School cannot edit company job',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'editJob',edit_data||jsonb_build_object('deadline',now()));RAISE EXCEPTION 'Past deadline';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Past edit denied',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'editJob',edit_data);
 PERFORM pg_temp.ok126('Edit updates shared URL',public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob)#>>'{info,title}'='Web Designer');
 PERFORM pg_temp.ok126('Applicants preserved',public.hiring_api(sc,'employer',NULL,NULL,token2,'resume',j)->>'resume'='cipher');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'editJob',edit_data);RAISE EXCEPTION 'Stale edit';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Stale edit denied',true);END;
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'editJob',edit_data||jsonb_build_object('id',req2,'revision',1,'deadline',now()+interval '2 days'));
 PERFORM pg_temp.ok126('Campus edit visible to member',public.hiring_api(sc,'student',uid+1,NULL,NULL,'detail',jsonb_build_object('id',req2))#>>'{info,title}'='Web Designer');
 saved_filter:='{"query":"design","filter":"all","arrangement":"Remote","type":"Internship","location":"TOR","days":"7","consent":true}';
 PERFORM pg_temp.ok126('Combined filters and deadline sort',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',saved_filter||'{"sort":"deadline"}')#>>'{items,0,id}'=req2::text);
 PERFORM pg_temp.ok126('Literal search',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',saved_filter||'{"location":"%"}')->'items'='[]');
 PERFORM pg_temp.ok126('Setting mismatch',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',saved_filter||'{"arrangement":"Hybrid"}')->'items'='[]');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'addAlert',saved_filter-'consent'); RAISE EXCEPTION 'Consent';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Alert consent required',true);END;
 PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'addAlert',saved_filter);
 alert_key:=(public.hiring_api(sc,'student',uid+2,NULL,NULL,'alerts','{}')#>>'{items,0,id}')::uuid;
 PERFORM pg_temp.ok126('Private saved search',alert_key IS NOT NULL AND public.hiring_api(sc,'student',uid+1,NULL,NULL,'alerts','{}')->'items'='[]');
 PERFORM pg_temp.ok126('Alert scope',public.hiring_api(sc||'x','student',uid+2,NULL,NULL,'alerts','{}')->'items'='[]');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'deleteAlert',jsonb_build_object('id',alert_key));RAISE EXCEPTION 'Peer';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Peer cannot delete alert',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'addAlert',saved_filter);RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Duplicate search blocked',true);END;
 PERFORM pg_temp.ok126('Earlier jobs excluded',public.hiring_api(sc,'student',uid+2,NULL,NULL,'browse','{"filter":"matches"}')->'items'='[]');
 UPDATE public.hiring_alerts SET since_at=now()-interval '1 hour' WHERE id=alert_key;
 UPDATE public.hiring_jobs SET created=now()-interval '10 minutes' WHERE id IN(req,req2);
 PERFORM pg_temp.ok126('Campus isolation in alerts',jsonb_array_length(public.hiring_api(sc,'student',uid+2,NULL,NULL,'browse','{"filter":"matches"}')->'items')=1);
 PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'pauseAlert',jsonb_build_object('id',alert_key));
 PERFORM pg_temp.ok126('Paused alert no mail',public.hiring_api(sc,'digest',NULL,NULL,NULL,'claim','{}')->>'skip'='true');
 PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'resumeAlert',jsonb_build_object('id',alert_key));
 PERFORM pg_temp.ok126('Resume avoids backfill',public.hiring_api(sc,'student',uid+2,NULL,NULL,'browse','{"filter":"matches"}')->'items'='[]');
 PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'addAlert',saved_filter||'{"query":""}');
 UPDATE public.hiring_alerts SET since_at=now()-interval '1 hour' WHERE scope=sc AND student=uid+2;
 UPDATE public.hiring_digests SET cursor_at=now()-interval '1 hour',due=now() WHERE scope=sc AND student=uid+2;
 PERFORM pg_temp.ok126('Digest scope',public.hiring_api(sc||'x','digest',NULL,NULL,NULL,'claim','{}')='{}');
 digest_data:=public.hiring_api(sc,'digest',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok126('Digest recipient and lease',digest_data->>'lease' IS NOT NULL AND digest_data->>'to'=(SELECT email FROM public.users WHERE id=uid+2));
 PERFORM pg_temp.ok126('Overlapping searches send once',public.hiring_api(sc,'digest',NULL,NULL,NULL,'claim','{}')='{}');
 PERFORM pg_temp.ok126('Stale digest lease rejected',public.hiring_api(sc,'digest',NULL,NULL,NULL,'finish',digest_data||jsonb_build_object('lease',gen_random_uuid(),'sent',true))->>'saved'='false');
 PERFORM pg_temp.ok126('Retry recorded',public.hiring_api(sc,'digest',NULL,NULL,NULL,'finish',digest_data||'{"sent":false}')->>'saved'='true');
 UPDATE public.hiring_digests SET due=now() WHERE scope=sc AND student=uid+2;
 v:=public.hiring_api(sc,'digest',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok126('Same delivery fresh lease',v->>'id'=digest_data->>'id' AND v->>'lease'<>digest_data->>'lease');
 PERFORM pg_temp.ok126('Digest completed',public.hiring_api(sc,'digest',NULL,NULL,NULL,'finish',v||'{"sent":true}')->>'saved'='true');
 PERFORM pg_temp.ok126('Daily interval',public.hiring_api(sc,'digest',NULL,NULL,NULL,'claim','{}')='{}');
 FOR alert_key IN SELECT id FROM public.hiring_alerts WHERE scope=sc AND student=uid+2 LOOP
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'deleteAlert',jsonb_build_object('id',alert_key));
 END LOOP;
 PERFORM pg_temp.ok126('Deletion stops digest',NOT EXISTS(SELECT FROM public.hiring_digests WHERE scope=sc AND student=uid+2));
 chat_args:=jsonb_build_object('id',volunteer,'requestId',gen_random_uuid(),'body','How is the interview structured?');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'sendMessage',chat_args);
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'sendMessage',chat_args);
 PERFORM pg_temp.ok126('Message retry once',(SELECT count(*)=1 FROM public.hiring_chat WHERE candidate=volunteer));
 PERFORM pg_temp.ok126('Recruiter unread',public.hiring_api(sc,'employer',NULL,NULL,token2,'candidates',j)#>>'{items,0,unread}'='1');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'thread',chat_args);RAISE EXCEPTION 'Peer message';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Peer message denied',true);END;
 BEGIN
  PERFORM public.hiring_api(sc||'x','student',uid+1,NULL,NULL,'thread',chat_args);RAISE EXCEPTION 'Scope message';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Conversation scope',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'sendMessage',chat_args);RAISE EXCEPTION 'Company message';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Foreign employer cannot write',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'thread',chat_args);RAISE EXCEPTION 'School message';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('School cannot read company conversation',true);END;
 v:=public.hiring_api(sc,'employer',NULL,NULL,token2,'thread',chat_args);
 PERFORM pg_temp.ok126('Private chat only',v#>>'{messages,0,body}'=chat_args->>'body' AND strpos(v::text,'cipher')=0 AND strpos(v::text,'@')=0);
 PERFORM pg_temp.ok126('Read clears badge',public.hiring_api(sc,'employer',NULL,NULL,token2,'candidates',j)#>>'{items,0,unread}'='0');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'sendMessage',chat_args||jsonb_build_object('requestId',gen_random_uuid(),'body','We will review your portfolio.'));
 PERFORM pg_temp.ok126('Reply visible',public.hiring_api(sc,'student',uid+1,NULL,NULL,'thread',chat_args)#>>'{messages,1,mine}'='false');
 safety:=jsonb_build_object('id',volunteer,'message',(SELECT seq::text FROM public.hiring_chat WHERE candidate=volunteer AND NOT from_student LIMIT 1),
   'category','Misleading listing','description','The recruiter is asking for a fee.');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'reportJob',safety);RAISE EXCEPTION 'Foreign evidence';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Foreign message denied',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'reportJob',safety||jsonb_build_object('message',(SELECT seq::text FROM public.hiring_chat WHERE candidate=volunteer AND from_student LIMIT 1)));RAISE EXCEPTION 'Own message';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Own message denied',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'reportJob',safety);
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'reportJob',safety);RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Duplicate open report rejected',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,token2,'reports','{"filter":"pending"}');RAISE EXCEPTION 'No MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Report queue requires admin MFA',true);END;
 v:=public.hiring_api(sc,'admin',uid,0,h,'reports','{"filter":"pending"}');
 PERFORM pg_temp.ok126('Only reported evidence',v#>>'{items,0,evidence,message}'='We will review your portfolio.' AND strpos(v::text,'How is the interview')=0 AND strpos(v::text,'cipher')=0 AND strpos(v::text,'reporter')=0);
 review_data:=jsonb_build_object('id',v#>>'{items,0,id}','revision',1,'jobRevision',v#>'{items,0,job_revision}','state','reviewing','note','Investigating this item');
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'moderate',review_data);
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,h,'moderate',review_data||'{"state":"removed"}');RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Stale moderation rejected',true);END;
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'moderate',review_data||'{"state":"dismissed","revision":2}');
 v:=public.hiring_api(sc,'student',uid+1,NULL,NULL,'myReports','{}');
 PERFORM pg_temp.ok126('Student sees status without private notes',v#>>'{items,0,status}'='dismissed' AND strpos(v::text,'Investigating')=0);
 PERFORM pg_temp.ok126('Report isolated from peer',public.hiring_api(sc,'student',uid+2,NULL,NULL,'myReports','{}')->'items'='[]');
 PERFORM pg_temp.ok126('Report isolated by scope',public.hiring_api(sc||'x','student',uid+1,NULL,NULL,'myReports','{}')->'items'='[]');
 PERFORM pg_temp.ok126('Dismiss leaves opening visible',public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob)->>'id'=req::text);
 PERFORM pg_temp.ok126('Private file lookup',public.hiring_api(sc,'employer',NULL,NULL,token2,'resume',j)->>'resume'='cipher');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||'{"state":"shortlisted"}');
 PERFORM pg_temp.ok126('Shortlist analytics',public.hiring_api(sc,'employer',NULL,NULL,token2,'jobs','{}')#>>'{items,0,shortlisted}'='1');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||'{"state":"declined"}');RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Review revision protected',true);END;
 INSERT INTO public.meeting_meetings(host_id,title,meeting_type,meeting_mode,starts_at,ends_at)
 VALUES(uid+3,'Interview','scheduled','one_on_one',now()+interval '1 day',now()+interval '1 day 30 minutes') RETURNING meeting_id INTO post_key;
 INSERT INTO public.meeting_invitation_links(meeting_id,scope,kind,token_digest,expires_at) VALUES(post_key,sc,'share',token2,now()+interval '1 day');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||jsonb_build_object('revision',2,'state','interview','digest',token2,'secret','private'));
 PERFORM pg_temp.ok126('Interview visible to applicant',public.hiring_api(sc,'student',uid+1,NULL,NULL,'mine',args)#>>'{items,0,invite}'='private');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'withdraw',j||'{"revision":3}');
 PERFORM pg_temp.ok126('Withdrawal purges documents',(SELECT details IS NULL AND secret IS NULL AND resume IS NULL FROM public.hiring_candidates WHERE id=volunteer));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'resume',j||'{"revision":4}');RAISE EXCEPTION 'Withdrawn';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Withdrawal revokes access',true);END;
 j:=jsonb_build_object('job',req2,'id',gen_random_uuid(),'consent',true,'letter','School');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j);
 PERFORM pg_temp.ok126('Withdrawal removes messages',NOT EXISTS(SELECT FROM public.hiring_chat WHERE candidate=volunteer));
 call_args:=jsonb_build_object('id',j->>'id','revision',1,'starts',now()+interval '40 days','minutes',30);
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'offerCall',call_args);RAISE EXCEPTION 'Student host';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Student cannot host',true);END;
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'offerCall',call_args);
 PERFORM pg_temp.ok126('School proposal',public.hiring_api(sc,'student',uid+1,NULL,NULL,'thread',call_args)#>>'{call,state}'='offered');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'acceptCall',call_args);RAISE EXCEPTION 'Stale offer';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Stale confirmation denied',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'declineCall',call_args||'{"revision":2}');
 PERFORM pg_temp.ok126('Decline preserves application',public.hiring_api(sc,'school',NULL,NULL,token3,'thread',call_args)#>>'{call,state}'='declined');
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'offerCall',call_args||'{"revision":3}');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'acceptCall',call_args||'{"revision":4}');
 PERFORM pg_temp.ok126('One reminder each',(SELECT count(*)=2 FROM public.hiring_events WHERE subject_id=(j->>'id')::uuid AND kind LIKE '%reminder' AND destination IS NOT NULL));
 BEGIN
  PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'joinCall',call_args||'{"revision":5}');RAISE EXCEPTION 'Early';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Early start rejected',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'cancelCall',call_args||'{"revision":5}');
 PERFORM pg_temp.ok126('Cancellation drops reminders',NOT EXISTS(SELECT FROM public.hiring_events WHERE subject_id=(j->>'id')::uuid AND kind LIKE '%reminder' AND destination IS NOT NULL));
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'offerCall',call_args||'{"revision":6}');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'acceptCall',call_args||'{"revision":7}');
 call_args:=call_args||'{"revision":8}';
 UPDATE public.hiring_calls SET starts=now()+interval '1 minute',ends=now()+interval '31 minutes' WHERE candidate=(j->>'id')::uuid;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'joinCall',call_args);RAISE EXCEPTION 'Before host';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Wait for host',true);END;
 v:=public.hiring_api(sc,'school',NULL,NULL,token3,'joinCall',call_args);
 room_test:=jsonb_build_object('id',v->>'room');
 PERFORM pg_temp.ok126('Shared room',public.hiring_api(sc,'student',uid+1,NULL,NULL,'joinCall',call_args)->>'room'=v->>'room');
 PERFORM pg_temp.ok126('Live guard',public.hiring_api(sc,'callGuard',NULL,NULL,NULL,'check',room_test)->>'allowed'='true');
 PERFORM pg_temp.ok126('Room scope',public.hiring_api(sc||'x','callGuard',NULL,NULL,NULL,'check',room_test)->>'allowed'='false');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'endCall',call_args);RAISE EXCEPTION 'Guest end';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Guest cannot end',true);END;
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'endCall',call_args);
 PERFORM pg_temp.ok126('Ended room blocked',public.hiring_api(sc,'callGuard',NULL,NULL,NULL,'check',room_test)->>'allowed'='false');
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'close',j);
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'decision',j||'{"revision":9,"state":"hired"}');
 PERFORM pg_temp.ok126('School analytics includes closed hire',public.hiring_api(sc,'school',NULL,NULL,token3,'analytics','{}')#>>'{summary,hired}'='1');
 PERFORM pg_temp.ok126('Employer excludes school hire',public.hiring_api(sc,'employer',NULL,NULL,token2,'analytics','{}')#>>'{summary,hired}'='0');
 PERFORM pg_temp.ok126('School hire visible',public.hiring_api(sc,'school',NULL,NULL,token3,'jobs','{}')#>>'{items,0,hired}'='1');

 PERFORM pg_temp.ok126('No automatic publication',jsonb_array_length(public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}')->'items')=2 AND NOT EXISTS(SELECT FROM public.hiring_jobs WHERE id IN (dk,dk2)));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'shareJob',webjob||'{"revision":5,"visible":false}');RAISE EXCEPTION 'Other owner';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Other employer cannot toggle',true);END;
 PERFORM pg_temp.ok126('Other company sees no drafts',public.hiring_api(sc,'employer',NULL,NULL,token1,'drafts','{}')->'items'='[]');
 FOREACH fn IN ARRAY ARRAY['editDraft','deleteDraft','publishDraft'] LOOP
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,fn,dp||ref);RAISE EXCEPTION 'Foreign draft';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Owner only '||fn,true);END;
 END LOOP;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref);RAISE EXCEPTION 'Incomplete';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Incomplete publication rejected',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'editDraft',dp||ref);
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref);RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Stale publication rejected',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'deleteDraft',jsonb_build_object('id',dk2,'revision',1));
 PERFORM pg_temp.ok126('Delete private copy',NOT EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk2));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref||'{"revision":2,"info":{"title":"Override"}}');
 PERFORM pg_temp.ok126('Publish saved snapshot',EXISTS(SELECT FROM public.hiring_jobs z WHERE z.id=dk AND z.company=org_key AND z.info->>'title'='Designer'));
 PERFORM pg_temp.ok126('Published draft removed',NOT EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'shareJob',webjob||jsonb_build_object('id',dk));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'close',jsonb_build_object('job',dk));
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'job',jsonb_build_object('id',dk));RAISE EXCEPTION 'Closed job';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Closed link hidden',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'reportJob',safety||jsonb_build_object('id',req,'message',''));
 v:=public.hiring_api(sc,'admin',uid,0,h,'reports','{"filter":"pending"}');
 review_data:=jsonb_build_object('id',v#>>'{items,0,id}','revision',1,'jobRevision',v#>'{items,0,job_revision}','state','removed','note','Confirmed impersonation');
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,h,'moderate',review_data||'{"jobRevision":100}');RAISE EXCEPTION 'Stale job';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Posting revision required',true);END;
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'moderate',review_data);
 PERFORM pg_temp.ok126('Removal closes and hides posting',(SELECT moderated AND closed AND NOT web_visible FROM public.hiring_jobs WHERE id=req));
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'job',webjob);RAISE EXCEPTION 'Removed still public';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Removal invalidates public link',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'candidates',jsonb_build_object('job',req));RAISE EXCEPTION 'Removed still open';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Removal restricts candidates',true);END;
 PERFORM pg_temp.ok126('Decision audit',(SELECT count(*)=1 FROM public.hiring_events WHERE scope=sc AND kind='moderation_removed' AND subject_id=(review_data->>'id')::uuid));
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',jsonb_build_object('id',org_key,'revision',3,'state','suspended','note','Suspend'));

 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}');RAISE EXCEPTION 'Suspended';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Suspended cannot read drafts',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'web',NULL,NULL,NULL,'company',jsonb_build_object('id',org_key));RAISE EXCEPTION 'Suspended profile';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Suspended company hidden',true);END;
 PERFORM pg_temp.ok126('Suspension and closure hide openings',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args)->'items'='[]');
 LOOP
  v:=public.hiring_api(sc,'mail',NULL,NULL,NULL,'claim','{}');
  EXIT WHEN v->>'skip' IS DISTINCT FROM 'true';
 END LOOP;
 PERFORM pg_temp.ok126('Scoped email lease',v->>'lease' IS NOT NULL);
 PERFORM pg_temp.ok126('Wrong lease denied',public.hiring_api(sc,'mail',NULL,NULL,NULL,'finish',v||jsonb_build_object('lease',gen_random_uuid(),'sent',true))->>'saved'='false');
 PERFORM pg_temp.ok126('Mail completed',public.hiring_api(sc,'mail',NULL,NULL,NULL,'finish',v||'{"sent":true}')->>'saved'='true');
 FOREACH tab IN ARRAY ARRAY['hiring_team','hiring_samples','hiring_security','hiring_reports','hiring_chat','hiring_calls','hiring_alerts','hiring_digests','hiring_drafts','hiring_employers','hiring_partners','hiring_jobs','hiring_candidates','hiring_saved','hiring_profiles','hiring_limits','hiring_events'] LOOP
  PERFORM pg_temp.ok126(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok126(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['hiring_dashboard(text,uuid,text,text,integer)','hiring_detach()','hiring_work(bigint,text)','hiring_check_factor(uuid,jsonb)','hiring_retire_thread()','hiring_thread(text,bigint,uuid,uuid,text,jsonb)','hiring_matches(public.hiring_jobs,bigint,jsonb)','hiring_api(text,text,bigint,integer,text,text,jsonb)','hiring_limit(text,text,integer)','hiring_available(public.hiring_jobs,bigint)'] LOOP
   PERFORM pg_temp.ok126(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend' AND fn LIKE 'hiring_api(%'));
  END LOOP;
 END LOOP;
END;
$$;
DO $$
DECLARE
 multi jsonb;env text:='https://test-'||gen_random_uuid()||'.invalid';
 link text:=repeat('b',64); sess text:=repeat('c',64); fresh text:=repeat('d',64);
 first_hash text:='s1:'||repeat('1',32)||':'||repeat('2',128);
 new_hash text:='s1:'||repeat('3',32)||':'||repeat('4',128);
 b jsonb:='{"email":"hr@fixture.invalid","hash":"address","ip":"source"}';
 answer jsonb; action text;
BEGIN
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 PERFORM pg_temp.ok126('No password before verification',public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b)->>'digest' IS NULL);
 PERFORM pg_temp.ok126('Link bound to email',public.hiring_api(env,'employer',NULL,NULL,link,'checkLink',b||'{"email":"other@fixture.invalid"}')->>'valid'='false');
 PERFORM pg_temp.ok126('Link bound to scope',public.hiring_api(env||'z','employer',NULL,NULL,link,'checkLink',b)->>'valid'='false');
 b:=b||jsonb_build_object('digest',first_hash,'next',sess);
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'setPasswordFinish',b);RAISE EXCEPTION 'Missing proof';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Proof required',true);END;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);
 answer:=public.hiring_api(env,'employer',NULL,NULL,sess,'account','{}');
 PERFORM pg_temp.ok126('Account hides credential',answer->>'hasPassword'='true' AND strpos(answer::text,first_hash)=0 AND answer->>'state'='new');
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);RAISE EXCEPTION 'Reuse';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Password link single use',true);END;
 FOREACH action IN ARRAY ARRAY['publish','candidates','resume'] LOOP
  BEGIN
   PERFORM public.hiring_api(env,'employer',NULL,NULL,sess,action,'{}');RAISE EXCEPTION 'Approval bypass';
  EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Password does not unlock '||action,true);END;
 END LOOP;
 UPDATE public.hiring_employers SET expires=now()-interval '2 days',until_at=now()-interval '2 hours' WHERE scope=env;
 PERFORM public.hiring_api(env,'mail',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok126('Credential preserved by cleanup',public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b)->>'digest'=first_hash);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 UPDATE public.hiring_employers SET expires=now()-interval '2 minutes' WHERE scope=env;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);RAISE EXCEPTION 'Expired';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Expired reset denied',true);END;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b||jsonb_build_object('digest',new_hash,'next',fresh));
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,sess,'account','{}');RAISE EXCEPTION 'Old session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Reset revokes old session',true);END;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b);RAISE EXCEPTION 'Old password';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Concurrent stale login denied',true);END;
 PERFORM pg_temp.ok126('New session valid',public.hiring_api(env,'employer',NULL,NULL,fresh,'account','{}')->>'hasPassword'='true');
 PERFORM public.hiring_api(env,'employer',NULL,NULL,fresh,'stageFactor',jsonb_build_object('digest',new_hash,'sealed','private-seed'));
 answer:=public.hiring_api(env,'employer',NULL,NULL,fresh,'setupLookup','{}');
 multi:=jsonb_build_object('step',floor(extract(epoch FROM clock_timestamp())/30)::bigint,'backup',repeat('b',64),'factorVersion',answer->>'version');
 PERFORM public.hiring_api(env,'employer',NULL,NULL,fresh,'enableFactor',multi);
 answer:=public.hiring_api(env,'employer',NULL,NULL,fresh,'security','{}');
 PERFORM pg_temp.ok126('Security history hides seed',answer->>'enabled'='true' AND strpos(answer::text,'private-seed')=0 AND strpos(answer::text,repeat('b',64))=0);
 b:=b||jsonb_build_object('digest',new_hash);
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b);RAISE EXCEPTION 'Missing second factor';
 EXCEPTION WHEN SQLSTATE 'P0428' THEN PERFORM pg_temp.ok126('Password requires second factor',true);END;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b||(multi-'backup'));RAISE EXCEPTION 'Replay';
 EXCEPTION WHEN SQLSTATE 'P0428' THEN PERFORM pg_temp.ok126('Repeated authenticator step denied',true);END;
 UPDATE public.hiring_employers SET challenge=link,expires=now()+interval '10 minutes' WHERE scope=env;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'exchange',b);RAISE EXCEPTION 'Link bypass';
 EXCEPTION WHEN SQLSTATE 'P0428' THEN PERFORM pg_temp.ok126('Link requires second factor',true);END;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);RAISE EXCEPTION 'Reset bypass';
 EXCEPTION WHEN SQLSTATE 'P0428' THEN PERFORM pg_temp.ok126('Password change requires second factor',true);END;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'exchange',b||(multi-'step')||jsonb_build_object('backup',repeat('d',64)));RAISE EXCEPTION 'Wrong backup';
 EXCEPTION WHEN SQLSTATE 'P0428' THEN PERFORM pg_temp.ok126('Wrong recovery rejected',true);END;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'exchange',b||(multi-'step'));
 PERFORM pg_temp.ok126('Recovery disables previous factor',public.hiring_api(env,'employer',NULL,NULL,sess,'security','{}')->>'enabled'='false');
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b||(multi-'step'));RAISE EXCEPTION 'Backup replay';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok126('Backup is single use',true);END;
 UPDATE public.hiring_employers SET challenge=link,expires=now()+interval '10 minutes' WHERE scope=env;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,sess,'revokeAccess','{}');
 PERFORM pg_temp.ok126('Sign out invalidates link and session',NOT EXISTS(SELECT FROM public.hiring_employers WHERE scope=env AND (session_hash IS NOT NULL OR challenge IS NOT NULL)));
 FOR i IN 1..13 LOOP
  answer:=public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b||'{"hash":"isolated"}');
 END LOOP;
 PERFORM pg_temp.ok126('Persistent login throttle',answer='{"limited":true}'::jsonb);
END;
$$;
DO $$
DECLARE
  org_token text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  team_token text:=repeat('d',64); team_ref jsonb; team_request jsonb;
  desk_data jsonb:='{"section":"overview","page":0,"filter":"all"}';
  second_token text:=repeat('c',64);
  posting uuid:=gen_random_uuid(); app uuid:=gen_random_uuid(); cert uuid:=gen_random_uuid(); payload jsonb; ref jsonb;
  t bigint; other_t bigint; student bigint:=990000000000+floor(random()*10000000)::bigint;
  outsider bigint:=student+1; suspended bigint:=student+2;
  c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
  sc text:='https://fixture-'||c::text||'.invalid';
  quiz jsonb:='{"title":"Colour","instructions":"Choose one","passPercent":70,"questions":[{"prompt":"Colour model for screens?","options":["RGB","CMYK"],"correct":0},{"prompt":"Which format scales?","options":["JPEG","SVG"],"correct":1}]}';
  brief jsonb:='{"title":"Flyer","instructions":"Design a flyer","criteria":"Contrast and hierarchy","points":50}';
  ver uuid; oldver uuid; pid bigint; a uuid; task uuid; sid103 uuid:=gen_random_uuid(); fresh uuid; v jsonb; r text; fn text; tab text;
BEGIN
  SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) LIMIT 1;
  IF t IS NULL THEN RAISE EXCEPTION 'An approved tutor is needed'; END IF;
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Activity learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
    (outsider,'Other learner',c::text||'-other@example.invalid','fixture','student','active',now()),
    (suspended,'Suspended',c::text||'-suspended@example.invalid','fixture','student','suspended',now());
  PERFORM public.course_save_draft(t,c,0,'Design','Create a flyer','Graphic Design','self_paced','beginner');
  PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Design','description',''));
  PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Practice','body',''));
  PERFORM public.course_content_apply(t,c,3,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Review','body','Review notes'));
  task:=(public.course_activity_save(t,c,l,4,'project',NULL,brief)->>'activityId')::uuid;
  a:=(public.course_activity_save(t,c,l2,5,'final_project',NULL,brief)->>'activityId')::uuid;
  PERFORM public.course_publication(t,c,1,6,true,sc);
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(outsider,c,sc);
  PERFORM public.course_work(student,c,sc,'submit',task,sid103,'Private answer',NULL,NULL);
  PERFORM public.course_work(t,c,sc,'grade',NULL,sid103,'Private feedback',NULL,45);
  fresh:=gen_random_uuid();
  PERFORM public.course_work(student,c,sc,'submit',a,fresh,'Private final',NULL,NULL);
  PERFORM public.course_work(t,c,sc,'grade',NULL,fresh,'Private feedback',NULL,49);
  v:=public.course_portfolio(student,sc,'available',NULL,NULL,NULL,NULL,NULL,NULL,0);
  ver:=(public.course_portfolio(student,sc,'save',sid103,NULL,'Flyer','First draft',NULL,NULL,NULL)->>'version')::uuid;
  INSERT INTO public.course_certificates(certificate_id,course_id,learner_id,scope,learner_name,course_title)
   VALUES(cert,c,student,sc,'Activity learner','Design');
  v:=public.hiring_api(sc,'student',student,NULL,NULL,'samples','{}');
  PERFORM pg_temp.ok126('Private certificate hidden',jsonb_array_length(v->'items')=1 AND v#>>'{items,0,version}'=ver::text);
  PERFORM pg_temp.ok126('Portfolio excludes assessment data',v::text NOT LIKE '%Private%' AND v::text NOT LIKE '%'||sid103::text||'%');
  PERFORM pg_temp.ok126('Selection scope',public.hiring_api(sc||'x','student',student,NULL,NULL,'samples','{}')->'items'='[]');
  PERFORM pg_temp.ok126('Selection owner',public.hiring_api(sc,'student',outsider,NULL,NULL,'samples','{}')->'items'='[]');
  UPDATE public.course_certificates SET shared=true WHERE certificate_id=cert;
  INSERT INTO public.hiring_employers(scope,email,session_hash,until_at,state,profile) VALUES
   (sc,'test@acme.example',org_token,now()+interval '1 hour','approved','{"name":"Acme"}'),
   (sc,'test@second.example',second_token,now()+interval '1 hour','approved','{"name":"Second"}');
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,org_token,'publish',jsonb_build_object('id',posting,'deadline',now()+interval '5 days','info',jsonb_build_object('title','Designer')));
  PERFORM public.hiring_api(sc,'student',student,NULL,NULL,'saveProfile','{"profile":{"skills":"Design"}}');
  PERFORM public.hiring_api(sc,'student',outsider,NULL,NULL,'saveProfile','{"profile":{"skills":"Writing"}}');
  ref:=jsonb_build_object('id',app);
  payload:=ref||jsonb_build_object('job',posting,'consent',true,'letter','Cover letter','sampleConsent',true,
   'samples',jsonb_build_array(jsonb_build_object('kind','project','version',ver),jsonb_build_object('kind','certificate','version',cert)));
  BEGIN
   PERFORM public.hiring_api(sc,'student',student,NULL,NULL,'apply',payload-'sampleConsent'); RAISE EXCEPTION 'Consent';
  EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Separate sample consent',true);END;
  BEGIN
   PERFORM public.hiring_api(sc,'student',outsider,NULL,NULL,'apply',payload); RAISE EXCEPTION 'Foreign work';
  EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok126('Peer cannot attach',true);END;
  PERFORM pg_temp.ok126('Rejected application rolled back',NOT EXISTS(SELECT FROM public.hiring_candidates WHERE id=app));
  PERFORM public.hiring_api(sc,'student',student,NULL,NULL,'apply',payload);
  v:=public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data);
  PERFORM pg_temp.ok126('One active job and one application',v#>>'{summary,open}'='1' AND v#>>'{summary,applicants}'='1');
  PERFORM pg_temp.ok126('Overview excludes contact details',v::text NOT LIKE '%@%' AND v::text NOT LIKE '%Cover letter%');
  PERFORM pg_temp.ok126('Activity includes applications',v->'items' @> '[{"kind":"company_application"}]'::jsonb);
  PERFORM pg_temp.ok126('No other company activity',public.hiring_api(sc,'employer',NULL,NULL,second_token,'desk',desk_data)->'items'='[]');
  PERFORM pg_temp.ok126('No interviews initially',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data||'{"section":"interviews"}')->'items'='[]');
  PERFORM pg_temp.ok126('Submitted filter',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data||'{"section":"pipeline","filter":"submitted"}')#>>'{items,0,id}'=app::text);
  PERFORM pg_temp.ok126('Page boundary',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data||'{"section":"applicants","page":1}')->'items'='[]');
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,org_token,'preferences','{"home":"jobs"}');
  PERFORM pg_temp.ok126('Landing page saved',public.hiring_api(sc,'employer',NULL,NULL,org_token,'account','{}')->>'home'='jobs');
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,second_token,'reviewApplicant',ref);RAISE EXCEPTION 'Cross company';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Other company denied applicant',true);END;
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,org_token,'inviteRecruiter','{"email":"test@second.example"}');RAISE EXCEPTION 'Other domain';
  EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok126('Company domain enforced',true);END;
  INSERT INTO public.hiring_employers(scope,email,session_hash,until_at,state,profile)
   VALUES(sc,'reviewer@acme.example',team_token,now()+interval '1 hour','pending','{"name":"Reviewer"}');
  team_ref:=public.hiring_api(sc,'employer',NULL,NULL,org_token,'inviteRecruiter','{"email":"reviewer@acme.example"}');
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'desk',desk_data);RAISE EXCEPTION 'No approval';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Pending dashboard data denied',true);END;
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'acceptTeam',team_ref);RAISE EXCEPTION 'No approval';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Pending team access denied',true);END;
  UPDATE public.hiring_employers SET state='approved' WHERE scope=sc AND session_hash=team_token;
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,second_token,'acceptTeam',team_ref);RAISE EXCEPTION 'Wrong email';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Invitation recipient bound',true);END;
  UPDATE public.hiring_team SET invited=now()-interval '8 days' WHERE id=(team_ref->>'id')::uuid;
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'acceptTeam',team_ref);RAISE EXCEPTION 'Expired invite';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Expired team invitation denied',true);END;
  team_ref:=public.hiring_api(sc,'employer',NULL,NULL,org_token,'inviteRecruiter','{"email":"reviewer@acme.example"}');
  team_request:=ref||jsonb_build_object('teamId',team_ref->>'id');
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'reviewApplicant',team_request);RAISE EXCEPTION 'Unaccepted';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Invitation alone grants nothing',true);END;
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'acceptTeam',team_ref);
  PERFORM pg_temp.ok126('Recruiter can read selected application',public.hiring_api(sc,'employer',NULL,NULL,team_token,'reviewApplicant',team_request)#>>'{details,skills}'='Design');
  PERFORM pg_temp.ok126('Recruiter samples',jsonb_array_length(public.hiring_api(sc,'employer',NULL,NULL,team_token,'work',team_request)->'items')=2);
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'decision',team_request||jsonb_build_object('job',posting,'state','hired','revision',1));RAISE EXCEPTION 'Hire';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Team cannot make final decision',true);END;
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'decision',team_request||jsonb_build_object('job',posting,'state','shortlisted','revision',1));
  PERFORM pg_temp.ok126('Shortlist counted once',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data)#>>'{summary,shortlisted}'='1');
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,org_token,'removeTeam',team_ref);
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,team_token,'reviewApplicant',team_request);RAISE EXCEPTION 'Revoked';
  EXCEPTION WHEN SQLSTATE '42501' THEN PERFORM pg_temp.ok126('Revocation ends future access',true);END;
  INSERT INTO public.hiring_chat(candidate,from_student,body) VALUES(app,true,'Testing messages');
  PERFORM pg_temp.ok126('Unread chat count',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data)#>>'{summary,unread}'='1');
  PERFORM pg_temp.ok126('Message thread discoverable',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data||'{"section":"messages","filter":"unread"}')#>>'{items,0,id}'=app::text);

  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,second_token,'work',ref); RAISE EXCEPTION 'Foreign recruiter';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok126('Other recruiter denied',true);END;
  v:=public.hiring_api(sc,'employer',NULL,NULL,org_token,'work',ref);
  PERFORM pg_temp.ok126('Ordered safe samples',v#>>'{items,0,title}'='Flyer' AND v#>>'{items,1,certificate}'=cert::text AND v::text NOT LIKE '%Private%');
  v:=public.hiring_api(sc,'employer',NULL,NULL,org_token,'analytics','{}');
  PERFORM pg_temp.ok126('Samples do not inflate totals',v#>>'{summary,shortlisted}'='1' AND v#>>'{summary,total}'='1' AND v::text NOT LIKE '%@%');
  PERFORM pg_temp.ok126('Other recruiter isolated',public.hiring_api(sc,'employer',NULL,NULL,second_token,'analytics','{}')#>>'{summary,total}'='0');
  PERFORM public.hiring_api(sc,'student',outsider,NULL,NULL,'removeSamples',ref);
  PERFORM pg_temp.ok126('Peer cannot detach',(SELECT count(*) FROM public.hiring_samples WHERE candidate=app)=2);
  UPDATE public.course_certificates SET shared=false WHERE certificate_id=cert;
  UPDATE public.course_certificates SET shared=true WHERE certificate_id=cert;
  PERFORM pg_temp.ok126('Resharing does not restore grant',jsonb_array_length(public.hiring_api(sc,'employer',NULL,NULL,org_token,'work',ref)->'items')=1);
  UPDATE public.course_portfolio_projects SET version=gen_random_uuid() WHERE submission_id=sid103;
  PERFORM pg_temp.ok126('Edit detaches project',NOT EXISTS(SELECT FROM public.hiring_samples WHERE candidate=app));
  INSERT INTO public.hiring_samples(candidate,slot,certificate,version) VALUES(app,1,cert,cert);
  PERFORM public.hiring_api(sc,'student',student,NULL,NULL,'removeSamples',ref);
  PERFORM pg_temp.ok126('Owner can detach',NOT EXISTS(SELECT FROM public.hiring_samples WHERE candidate=app));
  INSERT INTO public.hiring_samples(candidate,slot,certificate,version) VALUES(app,1,cert,cert);
  PERFORM public.hiring_api(sc,'student',student,NULL,NULL,'withdraw',ref||'{"revision":2}');
  PERFORM pg_temp.ok126('Withdrawal removes inbox item',public.hiring_api(sc,'employer',NULL,NULL,org_token,'desk',desk_data)#>>'{summary,applicants}'='0');
  PERFORM pg_temp.ok126('Withdraw detaches',NOT EXISTS(SELECT FROM public.hiring_samples WHERE candidate=app));
  PERFORM pg_temp.ok126('Withdrawal counted',public.hiring_api(sc,'employer',NULL,NULL,org_token,'analytics','{}')#>>'{summary,withdrawn}'='1');
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase126 ORDER BY n;
ROLLBACK;

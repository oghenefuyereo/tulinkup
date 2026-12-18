-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase118(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok118(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase118(test_name,result) VALUES(label,'PASS');
END;
$$;
DO $$
DECLARE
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
 PERFORM pg_temp.ok118('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok118('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok118('Login address bound',public.institution_portal(sc,'request',token2,v)->>'to'=addr);
 PERFORM pg_temp.ok118('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token1));
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok118('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Unlinked roster denied',true); END;
 BEGIN
  PERFORM public.partner_directory(sc,uid,0,h,application,'bad-'||domain_name,'CA');RAISE EXCEPTION 'Invalid school';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok118('Unrelated domain refused',true);END;
 v:=public.partner_directory(sc,uid,0,h,application,'students.'||domain_name,'CA');
 school:=(v->>'id')::bigint;
 PERFORM pg_temp.ok118('Directory creation grants no access',school IS NOT NULL AND NOT EXISTS(SELECT FROM public.institution_connections WHERE application_id=application));
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok118('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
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
 PERFORM pg_temp.ok118('Work email challenge',v->>'to'='hr@company.example');
 PERFORM pg_temp.ok118('Cooldown',public.hiring_api(sc,'employer',NULL,NULL,token2,'request',args)='{}');
 BEGIN
  PERFORM public.hiring_api(sc||'x','employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));RAISE EXCEPTION 'Wrong environment';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Login scope',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'exchange',jsonb_build_object('next',token2));RAISE EXCEPTION 'Replay';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('One time only',true);END;

 PERFORM pg_temp.ok118('Immediate workspace',public.hiring_api(sc,'employer',NULL,NULL,token2,'account','{}')->>'state'='new');
 dp:=jsonb_build_object('id',dk,'deadline',null,'info',jsonb_build_object('title','Designer','type','Internship','arrangement','Hybrid','description','','location','','pay',''));
 ref:=jsonb_build_object('id',dk,'revision',1);
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,NULL,'createDraft',dp);RAISE EXCEPTION 'Missing session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Unverified cannot draft',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'createDraft',dp);
 PERFORM pg_temp.ok118('Title only draft',public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}')#>>'{items,0,info,title}'='Designer');
 BEGIN
  PERFORM public.hiring_api(sc||'x','employer',NULL,NULL,token2,'drafts','{}');RAISE EXCEPTION 'Wrong environment';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Draft scope',true);END;
 UPDATE public.hiring_employers SET expires=now()-interval '2 days',until_at=now()-interval '1 hour' WHERE scope=sc AND session_hash=token2;
 PERFORM public.hiring_api(sc,'mail',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok118('Draft survives expired session cleanup',EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk));
 UPDATE public.hiring_employers SET until_at=now()+interval '1 hour' WHERE scope=sc AND session_hash=token2;
 j:='{"domain":"company.example","revision":1,"profile":{"name":"Design","representative":"Test rep","role":"Director","website":"https://company.example"}}';
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'register',j||'{"domain":"other.example"}');RAISE EXCEPTION 'Domain';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok118('Email domain bound',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'register',j);

 dp:=dp||jsonb_build_object('deadline',now()+interval '7 days','info',jsonb_build_object('title','Designer','type','Internship','arrangement','Hybrid','description','Create graphic designs for our new product launch.','location','Toronto','pay','CAD 18/hour'));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'createDraft',dp||jsonb_build_object('id',dk2));
 FOREACH fn IN ARRAY ARRAY['jobs','network','candidates','resume','decision','publishDraft'] LOOP
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,fn,jsonb_build_object('id',dk2,'revision',1));RAISE EXCEPTION 'Pending access';
  EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Pending denied '||fn,true);END;
 END LOOP;
 PERFORM pg_temp.ok118('Pending drafts private',NOT EXISTS(SELECT FROM public.hiring_jobs WHERE id IN (dk,dk2)));
 payload:=jsonb_build_object('id',req,'deadline',now()+interval '10 days','info',jsonb_build_object('title','Graphic Design','location','Toronto','type','Internship','description','Work on projects'));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publish',payload);RAISE EXCEPTION 'Unapproved';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Pending cannot publish',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,token2,'employers','{}');RAISE EXCEPTION 'No MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('MFA required',true);END;
 v:=public.hiring_api(sc,'admin',uid,0,h,'employers','{}');
 org_key:=(v#>>'{items,0,id}')::uuid;
 PERFORM pg_temp.ok118('Admin list excludes digests',org_key IS NOT NULL AND strpos(v::text,token2)=0);
 j:=jsonb_build_object('id',org_key,'revision',2,'state','approved','note','Checked');
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',j);
 BEGIN
  PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',j);RAISE EXCEPTION 'Stale approval';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Stale employer approval',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publish',payload);
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'publish',payload||jsonb_build_object('id',req2));
 args:='{"query":"","filter":"all","page":0}';
 v:=public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args);
 PERFORM pg_temp.ok118('Campus and employer jobs visible',jsonb_array_length(v->'items')=2);
 PERFORM pg_temp.ok118('Public listing excludes staff contacts',strpos(v::text,'hr@')=0 AND strpos(v::text,'Test rep')=0);
 PERFORM pg_temp.ok118('Outsider sees company only',jsonb_array_length(public.hiring_api(sc,'student',uid+2,NULL,NULL,'browse',args)->'items')=1);
 PERFORM pg_temp.ok118('Environment isolation',public.hiring_api(sc||'x','student',uid+1,NULL,NULL,'browse',args)->'items'='[]');
 PERFORM pg_temp.ok118('Search filters',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"query":"absent"}')->'items'='[]');
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'partner',jsonb_build_object('id',org_key,'state','invite'));
 PERFORM pg_temp.ok118('Partner pending',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"campus"}')->'items')=1);
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'partner',jsonb_build_object('id',application,'state','accept'));
 PERFORM pg_temp.ok118('Accepted partner included',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"campus"}')->'items')=2);
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'save',jsonb_build_object('job',req,'saved',true));
 PERFORM pg_temp.ok118('Saved job private',public.hiring_api(sc,'student',uid+3,NULL,NULL,'browse',args||'{"filter":"saved"}')->'items'='[]');
 PERFORM pg_temp.ok118('Saved job present',jsonb_array_length(public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args||'{"filter":"saved"}')->'items')=1);
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'saveProfile','{"profile":{"skills":"Design"}}');
 j:=jsonb_build_object('job',req,'id',volunteer,'consent',true,'letter','Cover note','resume','cipher');
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j||'{"consent":false}');RAISE EXCEPTION 'No consent';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok118('Consent required',true);END;
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+2,NULL,NULL,'apply',j||jsonb_build_object('job',req2));RAISE EXCEPTION 'Outside';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok118('Campus applications restricted',true);END;
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j);
 BEGIN
  PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j||jsonb_build_object('id',gen_random_uuid()));RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('One application per student and posting',true);END;
 PERFORM pg_temp.ok118('Peer cannot view application',public.hiring_api(sc,'student',uid+3,NULL,NULL,'mine',args)->'items'='[]');
 j:=j||'{"revision":1}';
 BEGIN
  PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'resume',j);RAISE EXCEPTION 'Foreign recruiter';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok118('School denied company resume',true);END;
 INSERT INTO public.hiring_employers(scope,email,session_hash,until_at,state) VALUES(sc,'foreign@other.example',token1,now()+interval '1 hour','approved');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,'candidates',j);RAISE EXCEPTION 'Foreign employer';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok118('Other employer denied',true);END;
 v:=public.hiring_api(sc,'employer',NULL,NULL,token2,'candidates',j);
 PERFORM pg_temp.ok118('Application snapshot excludes file',v#>>'{items,0,details,skills}'='Design' AND strpos(v::text,'cipher')=0);
 PERFORM pg_temp.ok118('Private file lookup',public.hiring_api(sc,'employer',NULL,NULL,token2,'resume',j)->>'resume'='cipher');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||'{"state":"shortlisted"}');
 PERFORM pg_temp.ok118('Shortlist analytics',public.hiring_api(sc,'employer',NULL,NULL,token2,'jobs','{}')#>>'{items,0,shortlisted}'='1');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||'{"state":"declined"}');RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Review revision protected',true);END;
 INSERT INTO public.meeting_meetings(host_id,title,meeting_type,meeting_mode,starts_at,ends_at)
 VALUES(uid+3,'Interview','scheduled','one_on_one',now()+interval '1 day',now()+interval '1 day 30 minutes') RETURNING meeting_id INTO post_key;
 INSERT INTO public.meeting_invitation_links(meeting_id,scope,kind,token_digest,expires_at) VALUES(post_key,sc,'share',token2,now()+interval '1 day');
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'decision',j||jsonb_build_object('revision',2,'state','interview','digest',token2,'secret','private'));
 PERFORM pg_temp.ok118('Interview visible to applicant',public.hiring_api(sc,'student',uid+1,NULL,NULL,'mine',args)#>>'{items,0,invite}'='private');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'withdraw',j||'{"revision":3}');
 PERFORM pg_temp.ok118('Withdrawal purges documents',(SELECT details IS NULL AND secret IS NULL AND resume IS NULL FROM public.hiring_candidates WHERE id=volunteer));
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'resume',j||'{"revision":4}');RAISE EXCEPTION 'Withdrawn';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Withdrawal revokes access',true);END;
 j:=jsonb_build_object('job',req2,'id',gen_random_uuid(),'consent',true,'letter','School');
 PERFORM public.hiring_api(sc,'student',uid+1,NULL,NULL,'apply',j);
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'close',j);
 PERFORM public.hiring_api(sc,'school',NULL,NULL,token3,'decision',j||'{"revision":1,"state":"hired"}');
 PERFORM pg_temp.ok118('School hire visible',public.hiring_api(sc,'school',NULL,NULL,token3,'jobs','{}')#>>'{items,0,hired}'='1');

 PERFORM pg_temp.ok118('No automatic publication',jsonb_array_length(public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}')->'items')=2 AND NOT EXISTS(SELECT FROM public.hiring_jobs WHERE id IN (dk,dk2)));
 PERFORM pg_temp.ok118('Other company sees no drafts',public.hiring_api(sc,'employer',NULL,NULL,token1,'drafts','{}')->'items'='[]');
 FOREACH fn IN ARRAY ARRAY['editDraft','deleteDraft','publishDraft'] LOOP
  BEGIN
   PERFORM public.hiring_api(sc,'employer',NULL,NULL,token1,fn,dp||ref);RAISE EXCEPTION 'Foreign draft';
  EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok118('Owner only '||fn,true);END;
 END LOOP;
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref);RAISE EXCEPTION 'Incomplete';
 EXCEPTION WHEN SQLSTATE '22023' THEN PERFORM pg_temp.ok118('Incomplete publication rejected',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'editDraft',dp||ref);
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref);RAISE EXCEPTION 'Stale';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok118('Stale publication rejected',true);END;
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'deleteDraft',jsonb_build_object('id',dk2,'revision',1));
 PERFORM pg_temp.ok118('Delete private copy',NOT EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk2));
 PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'publishDraft',ref||'{"revision":2,"info":{"title":"Override"}}');
 PERFORM pg_temp.ok118('Publish saved snapshot',EXISTS(SELECT FROM public.hiring_jobs z WHERE z.id=dk AND z.company=org_key AND z.info->>'title'='Designer'));
 PERFORM pg_temp.ok118('Published draft removed',NOT EXISTS(SELECT FROM public.hiring_drafts WHERE id=dk));
 PERFORM public.hiring_api(sc,'admin',uid,0,h,'verify',jsonb_build_object('id',org_key,'revision',3,'state','suspended','note','Suspend'));

 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,token2,'drafts','{}');RAISE EXCEPTION 'Suspended';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Suspended cannot read drafts',true);END;
 PERFORM pg_temp.ok118('Suspension and closure hide openings',public.hiring_api(sc,'student',uid+1,NULL,NULL,'browse',args)->'items'='[]');
 LOOP
  v:=public.hiring_api(sc,'mail',NULL,NULL,NULL,'claim','{}');
  EXIT WHEN v->>'skip' IS DISTINCT FROM 'true';
 END LOOP;
 PERFORM pg_temp.ok118('Scoped email lease',v->>'lease' IS NOT NULL);
 PERFORM pg_temp.ok118('Wrong lease denied',public.hiring_api(sc,'mail',NULL,NULL,NULL,'finish',v||jsonb_build_object('lease',gen_random_uuid(),'sent',true))->>'saved'='false');
 PERFORM pg_temp.ok118('Mail completed',public.hiring_api(sc,'mail',NULL,NULL,NULL,'finish',v||'{"sent":true}')->>'saved'='true');
 FOREACH tab IN ARRAY ARRAY['hiring_drafts','hiring_employers','hiring_partners','hiring_jobs','hiring_candidates','hiring_saved','hiring_profiles','hiring_limits','hiring_events'] LOOP
  PERFORM pg_temp.ok118(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok118(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['hiring_api(text,text,bigint,integer,text,text,jsonb)','hiring_limit(text,text,integer)','hiring_available(public.hiring_jobs,bigint)'] LOOP
   PERFORM pg_temp.ok118(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend' AND fn LIKE 'hiring_api(%'));
  END LOOP;
 END LOOP;
END;
$$;
DO $$
DECLARE
 env text:='https://test-'||gen_random_uuid()||'.invalid';
 link text:=repeat('b',64); sess text:=repeat('c',64); fresh text:=repeat('d',64);
 first_hash text:='s1:'||repeat('1',32)||':'||repeat('2',128);
 new_hash text:='s1:'||repeat('3',32)||':'||repeat('4',128);
 b jsonb:='{"email":"hr@fixture.invalid","hash":"address","ip":"source"}';
 answer jsonb; action text;
BEGIN
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 PERFORM pg_temp.ok118('No password before verification',public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b)->>'digest' IS NULL);
 PERFORM pg_temp.ok118('Link bound to email',public.hiring_api(env,'employer',NULL,NULL,link,'checkLink',b||'{"email":"other@fixture.invalid"}')->>'valid'='false');
 PERFORM pg_temp.ok118('Link bound to scope',public.hiring_api(env||'z','employer',NULL,NULL,link,'checkLink',b)->>'valid'='false');
 b:=b||jsonb_build_object('digest',first_hash,'next',sess);
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'setPasswordFinish',b);RAISE EXCEPTION 'Missing proof';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Proof required',true);END;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);
 answer:=public.hiring_api(env,'employer',NULL,NULL,sess,'account','{}');
 PERFORM pg_temp.ok118('Account hides credential',answer->>'hasPassword'='true' AND strpos(answer::text,first_hash)=0 AND answer->>'state'='new');
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);RAISE EXCEPTION 'Reuse';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Password link single use',true);END;
 FOREACH action IN ARRAY ARRAY['publish','candidates','resume'] LOOP
  BEGIN
   PERFORM public.hiring_api(env,'employer',NULL,NULL,sess,action,'{}');RAISE EXCEPTION 'Approval bypass';
  EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Password does not unlock '||action,true);END;
 END LOOP;
 UPDATE public.hiring_employers SET expires=now()-interval '2 days',until_at=now()-interval '2 hours' WHERE scope=env;
 PERFORM public.hiring_api(env,'mail',NULL,NULL,NULL,'claim','{}');
 PERFORM pg_temp.ok118('Credential preserved by cleanup',public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b)->>'digest'=first_hash);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 UPDATE public.hiring_employers SET expires=now()-interval '2 minutes' WHERE scope=env;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b);RAISE EXCEPTION 'Expired';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Expired reset denied',true);END;
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'request',b);
 PERFORM public.hiring_api(env,'employer',NULL,NULL,link,'setPasswordFinish',b||jsonb_build_object('digest',new_hash,'next',fresh));
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,sess,'account','{}');RAISE EXCEPTION 'Old session';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Reset revokes old session',true);END;
 BEGIN
  PERFORM public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordFinish',b);RAISE EXCEPTION 'Old password';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok118('Concurrent stale login denied',true);END;
 PERFORM pg_temp.ok118('New session valid',public.hiring_api(env,'employer',NULL,NULL,fresh,'account','{}')->>'hasPassword'='true');
 FOR i IN 1..13 LOOP
  answer:=public.hiring_api(env,'employer',NULL,NULL,NULL,'passwordLookup',b||'{"hash":"isolated"}');
 END LOOP;
 PERFORM pg_temp.ok118('Persistent login throttle',answer='{"limited":true}'::jsonb);
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase118 ORDER BY n;
ROLLBACK;

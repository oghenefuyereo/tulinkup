-- Run in staging only. No session token is issued or real account changed.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase113(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok113(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Failed check %',label; END IF;
 INSERT INTO pg_temp.phase113(test_name,result) VALUES(label,'PASS');
END;
$$;
DO $$
DECLARE
 payload jsonb; req uuid:=gen_random_uuid(); req2 uuid:=gen_random_uuid();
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
 PERFORM pg_temp.ok113('Inactive school denied',public.institution_portal(sc,'request',token2,v)='{}'::jsonb);
 SELECT challenge INTO challenge_id FROM public.institution_profiles WHERE application_id=application;
 PERFORM public.institution_setup(sc,uid,0,h,application,2,'verify',jsonb_build_object('challenge',challenge_id));
 PERFORM public.institution_setup(sc,uid,0,h,application,3,'activate','{"reason":"Fixture"}');
 PERFORM pg_temp.ok113('Different environment denied',public.institution_portal(sc||'x','request',token2,v)='{}'::jsonb);
 PERFORM pg_temp.ok113('Login address bound',public.institution_portal(sc,'request',token2,v)->>'to'=addr);
 PERFORM pg_temp.ok113('Cooldown enforced',public.institution_portal(sc,'request',token3,v)='{}'::jsonb);
 PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token3));
 BEGIN
  PERFORM public.institution_portal(sc,'exchange',token2,jsonb_build_object('next',token1));
  RAISE EXCEPTION 'Link reused';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok113('One-time login',true); END;
 BEGIN
  PERFORM public.institution_portal(sc||'x','overview',token3,'{}');
  RAISE EXCEPTION 'Scope leak';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok113('Session scope',true); END;
 v:=public.institution_portal(sc,'overview',token3,'{}');
 PERFORM pg_temp.ok113('Before campus connection',v->>'campus' IS NULL AND v->>'primary'='true' AND v->>'students'='0');
 BEGIN
  PERFORM public.institution_portal(sc,'students',token3,'{}');
  RAISE EXCEPTION 'Roster before link';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Unlinked roster denied',true); END;
 BEGIN
  PERFORM public.partner_directory(sc,uid,0,h,application,'bad-'||domain_name,'CA');RAISE EXCEPTION 'Invalid school';
 EXCEPTION WHEN invalid_parameter_value THEN PERFORM pg_temp.ok113('Unrelated domain refused',true);END;
 v:=public.partner_directory(sc,uid,0,h,application,'students.'||domain_name,'CA');
 school:=(v->>'id')::bigint;
 PERFORM pg_temp.ok113('Directory creation grants no access',school IS NOT NULL AND NOT EXISTS(SELECT FROM public.institution_connections WHERE application_id=application));
 INSERT INTO public.campus_institutions(id,name,slug,country_code,institution_type) OVERRIDING SYSTEM VALUE VALUES
 (other,'Other School','fixture-'||other,'CA','college');
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(other,'other-'||domain_name);
 BEGIN
  PERFORM public.institution_link(sc,uid,0,token1,application,'link',school);
  RAISE EXCEPTION 'Wrong MFA';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok113('Admin MFA required',true); END;
 BEGIN
  PERFORM public.institution_link(sc,uid,0,h,application,'link',other);
  RAISE EXCEPTION 'Unrelated school';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Unrelated campus denied',true); END;
 v:=public.institution_link(sc,uid,0,h,application,'link',school);
 PERFORM pg_temp.ok113('Verified subdomain',v->>'campus'=school::text AND jsonb_array_length(v->'options')=1);
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE VALUES
 (uid+1,'Test Member',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0),
 (uid+2,'Test Outsider',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+1,school,'student',token1,'students.'||domain_name,now()),(uid+2,other,'student',token2,'other-'||domain_name,now());
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid+3,'Test Peer',gen_random_uuid()::text||'@example.invalid','fixture','student','active',now(),0);
 INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
 VALUES(uid+3,school,'student',token3,'students.'||domain_name,now());
 args:=jsonb_build_object('campus',school::text);
 payload:=args||jsonb_build_object('id',req,'revision',0,'grade',90,'year',2,'code','DES101','course','Design','program','Design','privateId','private fixture','experience','','motivation','I love teaching','availability','Mon','consent',true);
 v:=public.peer_hiring(sc,uid+1,NULL,'peerList',args);
 PERFORM pg_temp.ok113('Connected partner accepts applications by default',v->>'paused'='false' AND v->>'funded'='false');
 BEGIN
  PERFORM public.peer_hiring(sc,uid+2,NULL,'peerApply',payload);RAISE EXCEPTION 'Wrong campus';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok113('Outside campus denied',true);END;
 BEGIN
  PERFORM public.peer_hiring(sc||'x',uid+1,NULL,'peerApply',payload);RAISE EXCEPTION 'Wrong scope';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok113('Scope isolation',true);END;
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload||'{"consent":false}');RAISE EXCEPTION 'No consent';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Consent required',true);END;
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload);
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload||jsonb_build_object('code','DES 101','id',req2));RAISE EXCEPTION 'Duplicate';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Normalized duplicate denied',true);END;
 payload:=payload||jsonb_build_object('id',req2,'code','DES102');
 PERFORM public.peer_hiring(sc,NULL,token3,'peerPolicy','{"minimum":80,"revision":0,"paused":true,"transcript":true}');
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload||jsonb_build_object('revision',1,'file',repeat('a',60)));RAISE EXCEPTION 'Paused';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Campus pause',true);END;
 PERFORM public.peer_hiring(sc,NULL,token3,'peerPolicy','{"minimum":80,"revision":1,"paused":false,"transcript":true}');
 payload:=payload||'{"revision":2}';
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload);RAISE EXCEPTION 'Missing transcript';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Required upload enforced',true);END;
 payload:=payload||jsonb_build_object('file',repeat('a',60));
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload||'{"grade":79}');RAISE EXCEPTION 'Too low';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Minimum grade enforced',true);END;
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerApply',payload);
 v:=public.peer_hiring(sc,NULL,token3,'peerList','{}');
 PERFORM pg_temp.ok113('Independent courses',jsonb_array_length(v->'items')=2);
 PERFORM pg_temp.ok113('List excludes private ID and file',v::text NOT LIKE '%private fixture%' AND strpos(v::text,repeat('a',60))=0);
 PERFORM pg_temp.ok113('Peer isolation',public.peer_hiring(sc,uid+3,NULL,'peerList',args)->'items'='[]'::jsonb);
 j:=args||jsonb_build_object('id',req,'revision',1);
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerRead',j);RAISE EXCEPTION 'Student read';
 EXCEPTION WHEN insufficient_privilege THEN PERFORM pg_temp.ok113('Staff document action restricted',true);END;
 PERFORM public.peer_hiring(sc,NULL,token3,'peerDecision',j||'{"decision":"documents","note":"Please provide proof"}');
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerFile',j||jsonb_build_object('revision',2,'file',repeat('b',60)));
 j:=j||'{"revision":3}';
 PERFORM pg_temp.ok113('Reviewer can read replacement',public.peer_hiring(sc,NULL,token3,'peerRead',j)->>'file'=repeat('b',60));
 INSERT INTO public.meeting_meetings(host_id,title,meeting_type,meeting_mode,starts_at,ends_at)
 VALUES(uid+3,'Interview','scheduled','one_on_one',now()+interval '1 day',now()+interval '1 day 30 minutes') RETURNING meeting_id INTO post_key;
 INSERT INTO public.meeting_invitation_links(meeting_id,scope,kind,token_digest,expires_at) VALUES(post_key,sc,'share',token2,now()+interval '1 day');
 PERFORM public.peer_hiring(sc,NULL,token3,'peerInterview',j||jsonb_build_object('digest',token2,'secret','private interview'));
 PERFORM pg_temp.ok113('Interview returned only to applicant',public.peer_hiring(sc,uid+1,NULL,'peerList',args)::text LIKE '%private interview%' AND public.peer_hiring(sc,NULL,token3,'peerList','{}')::text NOT LIKE '%private interview%' AND public.peer_hiring(sc,uid+3,NULL,'peerList',args)::text NOT LIKE '%private interview%');
 UPDATE public.meeting_invitation_links SET revoked_at=now() WHERE meeting_id=post_key;
 PERFORM pg_temp.ok113('Revoked interview hidden',public.peer_hiring(sc,uid+1,NULL,'peerList',args)::text NOT LIKE '%private interview%');
 j:=j||'{"revision":4}';
 PERFORM public.peer_hiring(sc,NULL,token3,'peerDecision',j||'{"decision":"shortlisted"}');
 j:=j||'{"revision":5,"decision":"approved","hours":2,"compensation":"CAD 18 per hour"}';
 BEGIN
  PERFORM public.peer_hiring(sc,NULL,token3,'peerDecision',j);RAISE EXCEPTION 'Funding required';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Sponsorship required to approve',true);END;
 PERFORM public.sponsored_admin(sc,uid,0,h,application,'enable',school);
 PERFORM public.peer_hiring(sc,NULL,token3,'peerDecision',j);
 PERFORM pg_temp.ok113('Purge document at decision',NOT EXISTS(SELECT FROM public.peer_course_files WHERE request_id=req));
 PERFORM pg_temp.ok113('Other course stays pending',(SELECT state='pending' FROM public.peer_course_requests WHERE id=req2));
 args:=args||'{"search":"DES","offset":0}';
 PERFORM pg_temp.ok113('Approval private until opted in',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 j:=jsonb_build_object('campus',school::text,'id',req,'revision',6);
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerPublish',j||'{"visible":true}');
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerSlot',j||jsonb_build_object('revision',7,'time',date_trunc('hour',now())+interval '2 days'));
 entry:=public.sponsored_student_listing(sc,uid+3,'directory',args)#>'{items,0}';
 PERFORM pg_temp.ok113('Course availability visible',entry->>'subject' LIKE 'DES101%' AND jsonb_array_length(entry->'slots')=1 AND NOT entry ?| ARRAY['grade','privateId','note','file']);
 j:=args||jsonb_build_object('slot',entry#>>'{slots,0,id}');
 BEGIN
  PERFORM public.peer_hiring(sc,uid+1,NULL,'peerBook',j);RAISE EXCEPTION 'Self booking';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok113('Self booking denied',true);END;
 INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(uid+1,uid+3);
 BEGIN
  PERFORM public.peer_hiring(sc,uid+3,NULL,'peerBook',j);RAISE EXCEPTION 'Blocked';
 EXCEPTION WHEN SQLSTATE 'P0404' THEN PERFORM pg_temp.ok113('Blocked peer denied',true);END;
 DELETE FROM public.user_blocks WHERE blocker_id=uid+1 AND blocked_id=uid+3;
 v:=public.peer_hiring(sc,uid+3,NULL,'peerBook',j);
 PERFORM pg_temp.ok113('Sponsored session reserved',EXISTS(SELECT FROM public.meeting_meetings m JOIN public.meeting_participants p USING(meeting_id) WHERE m.meeting_id=(v->>'meeting')::uuid AND m.host_id=uid+1 AND p.user_id=uid+3 AND p.participant_status='accepted'));
 BEGIN
  PERFORM public.peer_hiring(sc,uid+3,NULL,'peerBook',j);RAISE EXCEPTION 'Double booking';
 EXCEPTION WHEN SQLSTATE 'P0409' THEN PERFORM pg_temp.ok113('Double booking prevented',true);END;
 PERFORM public.sponsored_admin(sc,uid,0,h,application,'disable',school);
 PERFORM pg_temp.ok113('Revocation removes listing',public.sponsored_student_listing(sc,uid+3,'directory',args)->'items'='[]'::jsonb);
 PERFORM public.peer_hiring(sc,uid+1,NULL,'peerWithdraw',args||jsonb_build_object('id',req2,'revision',1));
 PERFORM pg_temp.ok113('Withdrawal clears remaining document',NOT EXISTS(SELECT FROM public.peer_course_files WHERE request_id=req2));
 PERFORM public.institution_link(sc,uid,0,h,application,'unlink',school);
 PERFORM pg_temp.ok113('Disconnect removes applications',NOT EXISTS(SELECT FROM public.peer_course_requests WHERE student=uid+1));
 FOREACH tab IN ARRAY ARRAY['peer_course_requests','peer_hiring_policy','peer_course_slots','peer_course_files'] LOOP
  PERFORM pg_temp.ok113(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=('public.'||tab)::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   PERFORM pg_temp.ok113(tab||' private '||r,NOT has_table_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,'public.'||tab,'SELECT,INSERT,UPDATE,REFERENCES'));
  END LOOP;
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH fn IN ARRAY ARRAY['peer_hiring(text,bigint,text,text,jsonb)','peer_current(bigint,bigint)','peer_course_retire()'] LOOP
   PERFORM pg_temp.ok113(fn||' / '||r,has_function_privilege(r,'public.'||fn,'EXECUTE')=(r='tulinkup_backend' AND fn LIKE 'peer_hiring(%'));
  END LOOP;
 END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase113 ORDER BY n;
ROLLBACK;

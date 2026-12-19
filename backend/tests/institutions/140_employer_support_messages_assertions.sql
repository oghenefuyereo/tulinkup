-- Run in staging after migration 140; all fixtures roll back.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok140(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Support 140 failed: %',label; END IF; END $$;
DO $$
DECLARE sc text:='https://support-'||gen_random_uuid()||'.invalid';
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); other_scope uuid:=gen_random_uuid();
 tok text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 tok2 text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 proof text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 uid bigint:=990000000000+floor(random()*10000000)::bigint;
 v jsonb; approval uuid; msg uuid; reply uuid; request_key uuid:=gen_random_uuid(); role_name text; admin_request uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at,session_version) OVERRIDING SYSTEM VALUE
 VALUES(uid,'Support fixture',gen_random_uuid()::text||'@example.invalid','fixture','admin','active',now(),0);
 INSERT INTO public.admin_access(user_id,tier) VALUES(uid,'super_admin');
 INSERT INTO public.admin_mfa_sessions(digest,user_id,session_version,expires_at) VALUES(proof,uid,0,now()+interval '5 minutes');
 INSERT INTO public.hiring_employers(id,scope,email,state,profile,session_hash,until_at) VALUES
 (a,sc,a||'@example.invalid','pending','{"name":"Fixture A"}',tok,now()+interval '1 hour'),
 (b,sc,b||'@example.invalid','pending','{"name":"Fixture B"}',tok2,now()+interval '1 hour'),
 (other_scope,sc||'x',other_scope||'@example.invalid','pending','{"name":"Other scope"}',tok,now()+interval '1 hour');
 PERFORM public.hiring_api(sc,'admin',uid,0,proof,'verify',jsonb_build_object('id',a,'revision',1,'state','approved','note','Approved by fixture administrator'));
 v:=public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportThread','{"page":0}');
 approval:=(v#>>'{items,0,id}')::uuid;
 PERFORM pg_temp.ok140('review transaction creates official message',v#>>'{items,0,kind}'='approved' AND v#>>'{items,0,body}'='Approved by fixture administrator' AND v#>>'{items,0,fromAdmin}'='true');
 PERFORM pg_temp.ok140('new review initially unread',public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSummary','{}')->>'unread'='1');
 PERFORM pg_temp.ok140('other employer cannot read',public.hiring_support_api(sc,'employer',NULL,NULL,tok2,'supportThread','{"page":0}')->'items'='[]'::jsonb);
 PERFORM public.hiring_support_api(sc,'employer',NULL,NULL,tok2,'supportRead',jsonb_build_object('ids',jsonb_build_array(approval)));
 PERFORM pg_temp.ok140('cross-company mark read ignored',public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSummary','{}')->>'unread'='1');
 PERFORM public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportRead',jsonb_build_object('ids',jsonb_build_array(approval)));
 PERFORM pg_temp.ok140('read clears own unread',public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSummary','{}')->>'unread'='0');
 v:=public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSend',jsonb_build_object('requestId',request_key,'body','Thank you'));
 reply:=(v->>'id')::uuid;
 PERFORM pg_temp.ok140('retry idempotent',public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSend',jsonb_build_object('requestId',request_key,'body','Thank you'))->>'id'=reply::text);
 v:=public.hiring_support_api(sc,'admin',uid,0,proof,'supportInbox','{"page":0}');
 PERFORM pg_temp.ok140('admin inbox receives reply',v#>>'{items,0,id}'=a::text AND v#>>'{items,0,unread}'='1');
 PERFORM public.hiring_support_api(sc,'admin',uid,0,proof,'supportRead',jsonb_build_object('id',a,'ids',jsonb_build_array(reply)));
 PERFORM pg_temp.ok140('admin marks only incoming reply read',(SELECT read_at IS NOT NULL FROM public.hiring_support_messages WHERE id=reply));
 v:=public.hiring_support_api(sc,'admin',uid,0,proof,'supportSend',jsonb_build_object('id',a,'requestId',admin_request,'body','Welcome!'));
 msg:=(v->>'id')::uuid;
 PERFORM pg_temp.ok140('admin reply creates unread badge and generic email job',public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportSummary','{}')->>'unread'='1'
 AND EXISTS(SELECT FROM public.hiring_events WHERE scope=sc AND subject_id=msg AND kind='employer_support_message'));
 PERFORM pg_temp.ok140('employer B cannot see messages in other scope',public.hiring_support_api(sc||'x','employer',NULL,NULL,tok,'supportThread','{"page":0}')->'items'='[]'::jsonb);
 BEGIN
  PERFORM public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportThread',jsonb_build_object('id',b,'page',0));
  RAISE EXCEPTION 'Employer chose other identity';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.hiring_support_api(sc,'admin',uid,0,repeat('a',64),'supportInbox','{"page":0}');
  RAISE EXCEPTION 'Invalid admin proof accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.hiring_support_api(sc,'admin',uid,0,proof,'supportThread',jsonb_build_object('id',other_scope,'page',0));
  RAISE EXCEPTION 'Cross-scope admin access';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.hiring_api(sc,'admin',uid,0,proof,'verify',jsonb_build_object('id',b,'revision',1,'state','declined','note','Please provide further details'));
 PERFORM pg_temp.ok140('declined employer may read review',public.hiring_support_api(sc,'employer',NULL,NULL,tok2,'supportThread','{"page":0}')#>>'{items,0,kind}'='declined');
 BEGIN
  PERFORM public.hiring_api(sc,'employer',NULL,NULL,tok2,'desk','{"section":"messages","filter":"all","page":0}');
  RAISE EXCEPTION 'Declined employer accessed applicant inbox';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM public.hiring_api(sc,'admin',uid,0,proof,'verify',jsonb_build_object('id',a,'revision',2,'state','suspended','note','Suspended fixture'));
 PERFORM pg_temp.ok140('suspension preserves approval and support thread',(SELECT count(*) FROM public.hiring_support_messages WHERE company=a)=4);
 BEGIN
  PERFORM public.hiring_support_api(sc,'employer',NULL,NULL,tok,'supportThread','{"page":0}');
  RAISE EXCEPTION 'Suspended employer accessed inbox';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  PERFORM pg_temp.ok140('private support table '||role_name,NOT has_table_privilege(role_name,'public.hiring_support_messages','SELECT,INSERT,UPDATE,DELETE'));
  PERFORM pg_temp.ok140('support RPC grant '||role_name,has_function_privilege(role_name,'public.hiring_support_api(text,text,bigint,integer,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'));
 END LOOP;
END $$;
ROLLBACK;
SELECT 'Employer support 140 assertions passed' AS result;

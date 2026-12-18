-- Rollback-only staging fixture. No external service calls.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok130(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Phase 130 failed: %',label; END IF; END;
$$;
CREATE FUNCTION pg_temp.deny130(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.ok130(actual=expected,stmt||' expected '||expected||', got '||actual);
END;
$$;
DO $$
DECLARE
 t bigint; student bigint:=992000000000+floor(random()*10000000)::bigint; peer bigint:=student+1; outsider bigint:=student+2;
 c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
 d1 uuid:=gen_random_uuid(); d2 uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid();
 sc text:='https://fixture-'||c::text||'.invalid';
 board jsonb:='{"filter":"all","offset":0}'; question jsonb:=jsonb_build_object('threadId',d1,'lessonId',l,'title','Question','body','How?');
 detail jsonb:=jsonb_build_object('threadId',d1,'offset',0); v jsonb; role_name text; tab text;
BEGIN
 SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 1;
 IF t IS NULL THEN RAISE EXCEPTION 'An approved staging tutor is required'; END IF;
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (student,'Phase12 learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
 (peer,'Phase12 peer',c::text||'-peer@example.invalid','fixture','student','active',now()),
 (outsider,'Phase12 outsider',c::text||'-outsider@example.invalid','fixture','student','active',now());
 PERFORM public.course_save_draft(t,c,0,'Phase12 course','Private fixture','Design','self_paced','beginner');
 PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Module','description',''));
 PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Lesson','body','Lesson notes'));
 PERFORM public.course_publication(t,c,1,3,true,sc);
 PERFORM public.course_enrol(student,c,sc);
 PERFORM public.course_enrol(peer,c,sc);
 PERFORM pg_temp.deny130(format('SELECT public.course_discussion(%s,%L,%L,%L,%L)',outsider,c,sc,'list',board),'42501');
 PERFORM pg_temp.deny130(format('SELECT public.course_discussion(%s,%L,%L,%L,%L)',student,c,sc||'x','list',board),'P0404');
 PERFORM public.course_discussion(student,c,sc,'create',question);
 PERFORM public.course_discussion(student,c,sc,'create',question);
 PERFORM public.course_discussion(t,c,sc,'create',jsonb_build_object('threadId',d2,'title','General','body','Welcome'));
 v:=public.course_discussion(peer,c,sc,'list',board);
 PERFORM pg_temp.ok130(jsonb_array_length(v->'threads')=2,'two unique topics');
 v:=public.course_discussion(peer,c,sc,'list',jsonb_build_object('filter','lesson','lessonId',l,'offset',0));
 PERFORM pg_temp.ok130(jsonb_array_length(v->'threads')=1 AND v#>>'{threads,0,id}'=d1::text,'lesson filter');
 PERFORM public.course_discussion(peer,c,sc,'reply',jsonb_build_object('threadId',d1,'replyId',r1,'body','Peer answer'));
 PERFORM public.course_discussion(peer,c,sc,'reply',jsonb_build_object('threadId',d1,'replyId',r1,'body','Peer answer'));
 PERFORM public.course_discussion(t,c,sc,'reply',jsonb_build_object('threadId',d1,'replyId',r2,'body','Instructor answer'));
 v:=public.course_discussion(student,c,sc,'detail',detail);
 PERFORM pg_temp.ok130(jsonb_array_length(v->'replies')=2,'two unique replies');
 PERFORM pg_temp.deny130(format('SELECT public.course_discussion(%s,%L,%L,%L,%L)',student,c,sc,'pin',jsonb_build_object('threadId',d1,'pinned',true)),'42501');
 PERFORM public.course_discussion(t,c,sc,'pin',jsonb_build_object('threadId',d1,'pinned',true));
 PERFORM pg_temp.ok130(public.course_discussion(student,c,sc,'list',board)#>>'{threads,0,id}'=d1::text,'pinned first');
 PERFORM pg_temp.deny130(format('SELECT public.course_discussion(%s,%L,%L,%L,%L)',peer,c,sc,'accept',jsonb_build_object('threadId',d1,'replyId',r1,'accepted',true)),'42501');
 PERFORM public.course_discussion(student,c,sc,'accept',jsonb_build_object('threadId',d1,'replyId',r1,'accepted',true));
 PERFORM pg_temp.ok130(public.course_discussion(t,c,sc,'detail',detail)#>>'{replies,0,id}'=r1::text,'author accepts');
 PERFORM public.course_discussion(t,c,sc,'accept',jsonb_build_object('threadId',d1,'replyId',r2,'accepted',true));
 v:=public.course_discussion(student,c,sc,'detail',detail);
 PERFORM pg_temp.ok130(v#>>'{replies,0,id}'=r2::text AND v#>>'{replies,0,instructor}'='true' AND v#>>'{replies,1,accepted}'='false','one answer and instructor badge');
 PERFORM public.course_discussion(student,c,sc,'accept',jsonb_build_object('threadId',d1,'replyId',r1,'accepted',true));
 INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(student,peer);
 v:=public.course_discussion(student,c,sc,'detail',detail);
 PERFORM pg_temp.ok130(jsonb_array_length(v->'replies')=1 AND v#>>'{replies,0,accepted}'='false','hidden blocked reply');
 v:=public.course_discussion(student,c,sc,'list',board);
 PERFORM pg_temp.ok130(v#>>'{threads,0,replyCount}'='1' AND v#>>'{threads,0,resolved}'='false','hidden blocked counts');
 DELETE FROM public.user_blocks WHERE blocker_id=student AND blocked_id=peer;
 PERFORM public.course_discussion(peer,c,sc,'remove_reply',jsonb_build_object('threadId',d1,'replyId',r1));
 PERFORM pg_temp.ok130(public.course_discussion(student,c,sc,'list',board)#>>'{threads,0,resolved}'='false','removed answer clears resolution');
 PERFORM public.course_discussion(t,c,sc,'remove_thread',jsonb_build_object('threadId',d1));
 PERFORM pg_temp.deny130(format('SELECT public.course_discussion(%s,%L,%L,%L,%L)',student,c,sc,'detail',detail),'P0404');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH tab IN ARRAY ARRAY['course_discussion_threads','course_discussion_replies'] LOOP
   PERFORM pg_temp.ok130(NOT has_table_privilege(role_name,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE'),'private table / '||role_name);
  END LOOP;
  PERFORM pg_temp.ok130(has_function_privilege(role_name,'public.course_discussion(bigint,uuid,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'private RPC / '||role_name);
 END LOOP;
END;
$$;
SELECT 'Phase 130 assertions passed' AS result;
ROLLBACK;

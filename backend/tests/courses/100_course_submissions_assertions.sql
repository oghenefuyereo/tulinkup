-- Staging fixtures only. No notifications, provider calls or permanent learners.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase100(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok100(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase100(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny100(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok100(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
END;
$$;
DO $$
DECLARE
  t bigint; other_t bigint; student bigint:=990000000000+floor(random()*10000000)::bigint;
  outsider bigint:=student+1; suspended bigint:=student+2;
  c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
  sc text:='https://fixture-'||c::text||'.invalid';
  quiz jsonb:='{"title":"Colour","instructions":"Choose one","passPercent":70,"questions":[{"prompt":"Colour model for screens?","options":["RGB","CMYK"],"correct":0},{"prompt":"Which format scales?","options":["JPEG","SVG"],"correct":1}]}';
  brief jsonb:='{"title":"Flyer","instructions":"Design a flyer","criteria":"Contrast and hierarchy","points":50}';
  a uuid; task uuid; attempt uuid:=gen_random_uuid(); fresh uuid; v jsonb; r text; fn text; tab text;
BEGIN
  SELECT min(id),max(id) INTO t,other_t FROM (SELECT u.id FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 2) x;
  IF t IS NULL OR t=other_t THEN RAISE EXCEPTION 'Two approved staging tutors needed'; END IF;
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Activity learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
    (outsider,'Other learner',c::text||'-other@example.invalid','fixture','student','active',now()),
    (suspended,'Suspended',c::text||'-suspended@example.invalid','fixture','student','suspended',now());
  PERFORM public.course_save_draft(t,c,0,'Design','Create a flyer','Graphic Design','self_paced','beginner');
  PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Design','description',''));
  PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Practice','body',''));
  PERFORM public.course_content_apply(t,c,3,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Review','body','Review notes'));
  task:=(public.course_activity_save(t,c,l,4,'assignment',NULL,brief)->>'activityId')::uuid;
  a:=(public.course_activity_save(t,c,l,5,'quiz',NULL,quiz)->>'activityId')::uuid;
  PERFORM public.course_publication(t,c,1,6,true,sc);
  PERFORM pg_temp.deny100('Unenrolled denied',format('SELECT public.course_work(%s,%L,%L,''list'',NULL,NULL,NULL,NULL,0)',student,c,sc),'42501');
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(outsider,c,sc);
  PERFORM pg_temp.deny100('Wrong scope denied',format('SELECT public.course_work(%s,%L,%L,''list'',NULL,NULL,NULL,NULL,0)',student,c,sc||'x'),'P0404');
  PERFORM pg_temp.deny100('Owner preview denied',format('SELECT public.course_work(%s,%L,%L,''submit'',%L,%L,''x'',NULL,NULL)',t,c,sc,task,attempt),'42501');
  PERFORM pg_temp.deny100('Quiz rejected',format('SELECT public.course_work(%s,%L,%L,''submit'',%L,%L,''x'',NULL,NULL)',student,c,sc,a,attempt),'P0404');
  PERFORM pg_temp.deny100('Blank rejected',format('SELECT public.course_work(%s,%L,%L,''submit'',%L,%L,'' '',NULL,NULL)',student,c,sc,task,attempt),'22023');
  PERFORM public.course_work(student,c,sc,'submit',task,attempt,'Design',NULL,NULL);
  PERFORM public.course_work(student,c,sc,'submit',task,attempt,'Design',NULL,NULL);
  v:=public.course_work(t,c,sc,'pending',NULL,NULL,NULL,NULL,0);
  PERFORM pg_temp.ok100('One pending after retry',jsonb_array_length(v->'items')=1 AND v->'items'->0->>'name'='Activity learner');
  PERFORM pg_temp.ok100('No email exposed',v::text NOT LIKE '%@example.invalid%');
  PERFORM pg_temp.ok100('Enrolled peer sees nothing',public.course_work(outsider,c,sc,'list',NULL,NULL,NULL,NULL,0)->'items'='[]'::jsonb);
  PERFORM pg_temp.deny100('Learner cannot grade',format('SELECT public.course_work(%s,%L,%L,''grade'',NULL,%L,''good'',NULL,20)',student,c,sc,attempt),'42501');
  PERFORM pg_temp.deny100('Peer cannot review',format('SELECT public.course_work(%s,%L,%L,''grade'',NULL,%L,''good'',NULL,20)',outsider,c,sc,attempt),'P0404');
  PERFORM pg_temp.deny100('Excess marks rejected',format('SELECT public.course_work(%s,%L,%L,''grade'',NULL,%L,''good'',NULL,51)',t,c,sc,attempt),'22023');
  PERFORM pg_temp.deny100('No second pending attempt',format('SELECT public.course_work(%s,%L,%L,''submit'',%L,%L,''x'',NULL,NULL)',student,c,sc,task,gen_random_uuid()),'P0409');
  PERFORM public.course_work(t,c,sc,'revise',NULL,attempt,'Add contrast',NULL,NULL);
  PERFORM pg_temp.ok100('Learner gets feedback',public.course_work(student,c,sc,'list',task,NULL,NULL,NULL,0)->'items'->0->>'feedback'='Add contrast');
  fresh:=gen_random_uuid();
  v:=public.course_work(student,c,sc,'check',task,fresh,NULL,repeat('a',64)||'.pdf',NULL);
  PERFORM pg_temp.ok100('Upload preflight',v->>'saved'='false');
  PERFORM public.course_work(student,c,sc,'submit',task,fresh,NULL,repeat('a',64)||'.pdf',NULL);
  PERFORM pg_temp.deny100('Peer download denied',format('SELECT public.course_work(%s,%L,%L,''download'',NULL,%L,NULL,NULL,NULL)',outsider,c,sc,fresh),'P0404');
  PERFORM pg_temp.ok100('Owner can retrieve file key',public.course_work(t,c,sc,'download',NULL,fresh,NULL,NULL,NULL)->>'key'=(repeat('a',64)||'.pdf'));
  PERFORM public.course_work(t,c,sc,'grade',NULL,fresh,'Well done',NULL,50);
  PERFORM public.course_work(t,c,sc,'grade',NULL,fresh,'Well done',NULL,50);
  PERFORM pg_temp.deny100('Stale grade denied',format('SELECT public.course_work(%s,%L,%L,''grade'',NULL,%L,''changed'',NULL,20)',t,c,sc,fresh),'P0409');
  v:=public.course_work(student,c,sc,'list',task,NULL,NULL,NULL,0);
  PERFORM pg_temp.ok100('Attempts retained',jsonb_array_length(v->'items')=2 AND v->'items'->0->>'marks'='50' AND v::text NOT LIKE '%aaaaaa%');
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(student,t);
  PERFORM pg_temp.ok100('Blocked hidden',public.course_work(t,c,sc,'list',NULL,NULL,NULL,NULL,0)->'items'='[]'::jsonb);
  PERFORM pg_temp.deny100('Blocked download denied',format('SELECT public.course_work(%s,%L,%L,''download'',NULL,%L,NULL,NULL,NULL)',t,c,sc,fresh),'P0404');
  PERFORM pg_temp.ok100('RLS enabled',(SELECT relrowsecurity FROM pg_class WHERE oid='public.course_submissions'::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.ok100('Table restricted '||r,NOT has_table_privilege(r,'public.course_submissions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_any_column_privilege(r,'public.course_submissions','SELECT,INSERT,UPDATE'));
    PERFORM pg_temp.ok100('RPC grants '||r,has_function_privilege(r,'public.course_work(bigint,uuid,text,text,uuid,uuid,text,text,integer)','EXECUTE')=(r='tulinkup_backend'));
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE failed text;
BEGIN
 SELECT string_agg(test_name,', ' ORDER BY n) INTO failed FROM pg_temp.phase100 WHERE result<>'PASS';
 IF failed IS NOT NULL THEN RAISE EXCEPTION 'Verification failed %',failed; END IF;
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase100 ORDER BY n;
ROLLBACK;

-- Staging fixtures only. No notifications, provider calls or permanent learners.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase101(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok101(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase101(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny101(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok101(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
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
  PERFORM pg_temp.deny101('Unenrolled denied',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',student,c,l,sc),'42501');
  PERFORM pg_temp.deny101('Tutor preview denied',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',t,c,l,sc),'42501');
  PERFORM pg_temp.deny101('Suspended denied',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',suspended,c,l,sc),'42501');
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(outsider,c,sc);
  PERFORM pg_temp.deny101('Unknown lesson',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',student,c,gen_random_uuid(),sc),'P0404');
  PERFORM pg_temp.deny101('Wrong scope',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',student,c,l,sc||'x'),'P0404');
  PERFORM pg_temp.deny101('Roster owner only',format('SELECT public.course_progress_roster(%s,%L,%L,0)',student,c,sc),'42501');
  v:=public.course_study(student,c,l,sc);
  PERFORM pg_temp.ok101('Opening does not complete',v->'course'->'progress'->>'percent'='0');
  v:=public.course_complete_lesson(student,c,l,sc);
  PERFORM pg_temp.ok101('Both activities needed',jsonb_array_length(v->'pending')=2);
  v:=public.course_complete_lesson(student,c,l2,sc);
  PERFORM pg_temp.ok101('Halfway',v->'progress'->>'percent'='50' AND v->>'certificateId' IS NULL);
  v:=public.course_complete_lesson(student,c,l2,sc);
  PERFORM pg_temp.ok101('Idempotent',v->'progress'->>'done'='1');
  PERFORM pg_temp.ok101('Peer isolated',public.course_overview(outsider,c,sc)->'course'->'progress'->>'done'='0');
  PERFORM public.course_quiz_submit(student,c,l,a,gen_random_uuid(),'[0,0]',sc);
  PERFORM pg_temp.ok101('Failed quiz insufficient',jsonb_array_length(public.course_complete_lesson(student,c,l,sc)->'pending')=2);
  PERFORM public.course_quiz_submit(student,c,l,a,gen_random_uuid(),'[0,1]',sc);
  PERFORM public.course_quiz_submit(student,c,l,a,gen_random_uuid(),'[1,0]',sc);
  PERFORM public.course_work(student,c,sc,'submit',task,attempt,'Design',NULL,NULL);
  v:=public.course_complete_lesson(student,c,l,sc);
  PERFORM pg_temp.ok101('Best pass counts, work pending',jsonb_array_length(v->'pending')=1 AND v->'pending'->0->>'kind'='assignment');
  PERFORM public.course_work(t,c,sc,'revise',NULL,attempt,'Try again',NULL,NULL);
  PERFORM pg_temp.ok101('Revision still pending',public.course_complete_lesson(student,c,l,sc)?'pending');
  fresh:=gen_random_uuid();
  PERFORM public.course_work(student,c,sc,'submit',task,fresh,'New design',NULL,NULL);
  PERFORM public.course_work(t,c,sc,'grade',NULL,fresh,'Complete',NULL,50);
  v:=public.course_complete_lesson(student,c,l,sc);
  fresh:=(v->>'certificateId')::uuid;
  PERFORM pg_temp.ok101('Issued at 100 percent',fresh IS NOT NULL AND v->'progress'->>'percent'='100');
  PERFORM pg_temp.ok101('Stable certificate ID',public.course_complete_lesson(student,c,l,sc)->>'certificateId'=fresh::text);
  PERFORM pg_temp.ok101('One award',(SELECT count(*)=1 FROM public.course_certificates WHERE course_id=c));
  v:=public.course_catalog(student,sc,'learning','','',0);
  PERFORM pg_temp.ok101('Learning dashboard progress',v->'courses'->0->'progress'->>'percent'='100');
  v:=public.course_progress_roster(t,c,sc,0);
  PERFORM pg_temp.ok101('Tutor sees progress without emails',jsonb_array_length(v->'items')=2 AND v::text NOT LIKE '%@example.invalid%' AND v::text NOT LIKE '%certificateId%');
  PERFORM pg_temp.ok101('Peer has no certificates',public.course_awards(outsider,sc,0,NULL,NULL)->'items'='[]'::jsonb);
  PERFORM pg_temp.deny101('Private by default',format('SELECT public.course_verify_certificate(%L,%L)',fresh,sc),'P0404');
  PERFORM pg_temp.deny101('Only learner can share',format('SELECT public.course_awards(%s,%L,0,%L,true)',t,sc,fresh),'P0404');
  PERFORM public.course_awards(student,sc,0,fresh,true);
  v:=public.course_verify_certificate(fresh,sc);
  PERFORM pg_temp.ok101('Minimal public fields',v->>'name'='Activity learner' AND v->>'title'='Design' AND v-ARRAY['id','name','title','issuedAt']='{}'::jsonb);
  PERFORM pg_temp.deny101('Verification scope',format('SELECT public.course_verify_certificate(%L,%L)',fresh,sc||'x'),'P0404');
  PERFORM public.course_awards(student,sc,0,fresh,false);
  PERFORM pg_temp.deny101('Sharing disabled',format('SELECT public.course_verify_certificate(%L,%L)',fresh,sc),'P0404');
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(t,student);
  PERFORM pg_temp.ok101('Blocked learner hidden',jsonb_array_length(public.course_progress_roster(t,c,sc,0)->'items')=1);
  PERFORM pg_temp.deny101('Blocked completion denied',format('SELECT public.course_complete_lesson(%s,%L,%L,%L)',student,c,l,sc),'P0404');
  DELETE FROM public.user_blocks WHERE blocker_id=t AND blocked_id=student;
  PERFORM public.course_publication(t,c,2,6,false,sc);
  PERFORM pg_temp.ok101('Private history after unpublish',public.course_awards(student,sc,0,NULL,NULL)->'items'->0->>'id'=fresh::text);
  PERFORM public.course_activity_save(t,c,l,6,'quiz',a,quiz);
  PERFORM public.course_publication(t,c,3,7,true,sc);
  PERFORM pg_temp.ok101('New quiz version requires new completion',public.course_overview(student,c,sc)->'course'->'progress'->>'percent'='50');
  FOREACH tab IN ARRAY ARRAY['public.course_lesson_progress','public.course_certificates'] LOOP
    PERFORM pg_temp.ok101('RLS '||tab,(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
      PERFORM pg_temp.ok101('Restricted '||tab||' / '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE'));
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    FOREACH fn IN ARRAY ARRAY['public.course_complete_lesson(bigint,uuid,uuid,text)','public.course_progress_roster(bigint,uuid,text,integer)','public.course_awards(bigint,text,integer,uuid,boolean)','public.course_verify_certificate(uuid,text)'] LOOP
      PERFORM pg_temp.ok101(fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.course_task_versions(uuid)','public.course_progress_summary(uuid,bigint,text)','public.course_card(public.learning_courses,bigint)'] LOOP
      PERFORM pg_temp.ok101(fn||' private / '||r,NOT has_function_privilege(r,fn,'EXECUTE'));
    END LOOP;
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE failed text;
BEGIN
 SELECT string_agg(test_name,', ' ORDER BY n) INTO failed FROM pg_temp.phase101 WHERE result<>'PASS';
 IF failed IS NOT NULL THEN RAISE EXCEPTION 'Verification failed %',failed; END IF;
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase101 ORDER BY n;
ROLLBACK;

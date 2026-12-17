-- Staging fixtures only. No notifications, provider calls or permanent learners.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase099(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok099(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase099(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny099(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok099(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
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
  PERFORM pg_temp.ok099('Valid quiz accepted',public.course_activity_valid('quiz',quiz));
  PERFORM pg_temp.ok099('Pass percentage invalid',public.course_activity_valid('quiz',quiz||'{"passPercent":101}'::jsonb) IS NOT TRUE);
  PERFORM pg_temp.ok099('Empty quiz invalid',public.course_activity_valid('quiz',quiz||'{"questions":[]}'::jsonb) IS NOT TRUE);
  PERFORM pg_temp.ok099('Answer index out of range',public.course_activity_valid('quiz',jsonb_set(quiz,'{questions,0,correct}','2')) IS NOT TRUE);
  PERFORM pg_temp.ok099('Duplicate options invalid',public.course_activity_valid('quiz',jsonb_set(quiz,'{questions,0,options}','["RGB","rgb"]')) IS NOT TRUE);
  PERFORM pg_temp.ok099('Extra answer fields invalid',public.course_activity_valid('quiz',jsonb_set(quiz,'{questions,0,secret}','true')) IS NOT TRUE);
  PERFORM pg_temp.ok099('Blank instructions invalid',public.course_activity_valid('project',brief||'{"instructions":" "}'::jsonb) IS NOT TRUE);
  PERFORM pg_temp.ok099('Zero points invalid',public.course_activity_valid('assignment',brief||'{"points":0}'::jsonb) IS NOT TRUE);
  PERFORM pg_temp.ok099('Missing criteria key invalid',public.course_activity_valid('assignment',brief-'criteria') IS NOT TRUE);
  PERFORM pg_temp.deny099('Learner cannot author',format('SELECT public.course_activity_save(%s,%L,%L,4,%L,NULL,%L)',student,c,l,'quiz',quiz),'42501');
  PERFORM pg_temp.deny099('Other tutor cannot author',format('SELECT public.course_activity_save(%s,%L,%L,4,%L,NULL,%L)',other_t,c,l,'quiz',quiz),'P0404');
  PERFORM pg_temp.deny099('Foreign lesson denied',format('SELECT public.course_activity_save(%s,%L,%L,4,%L,NULL,%L)',t,c,gen_random_uuid(),'quiz',quiz),'P0404');
  PERFORM pg_temp.deny099('Stale draft denied',format('SELECT public.course_activity_save(%s,%L,%L,3,%L,NULL,%L)',t,c,l,'quiz',quiz),'P0409');
  v:=public.course_activity_save(t,c,l,4,'quiz',NULL,quiz);a:=(v->>'activityId')::uuid;
  PERFORM pg_temp.ok099('New quiz increments revision',a IS NOT NULL AND v->>'revision'='5');
  PERFORM pg_temp.deny099('Duplicate quiz denied',format('SELECT public.course_activity_save(%s,%L,%L,5,%L,NULL,%L)',t,c,l,'quiz',quiz),'P0409');
  task:=(public.course_activity_save(t,c,l,5,'assignment',NULL,brief)->>'activityId')::uuid;
  PERFORM public.course_activity_save(t,c,l,6,'project',NULL,brief);
  PERFORM public.course_activity_save(t,c,l,7,'final_project',NULL,brief);
  v:=public.course_builder(t,c,l,sc)->'lesson'->'activities';
  PERFORM pg_temp.ok099('All four kinds saved',jsonb_array_length(v)=4 AND v->3->>'kind'='final_project');
  PERFORM pg_temp.ok099('Owner gets quiz key in draft',v->0->'questions'->1->>'correct'='1');
  PERFORM pg_temp.ok099('Criteria and points returned',v->1->>'criteria'='Contrast and hierarchy' AND v->1->>'points'='50');
  PERFORM pg_temp.deny099('Wrong previous version rejected',format('SELECT public.course_activity_save(%s,%L,%L,8,%L,%L,NULL)',t,c,l,'assignment',a),'P0409');
  PERFORM pg_temp.deny099('Invalid replacement rejected',format('SELECT public.course_activity_save(%s,%L,%L,8,%L,%L,%L)',t,c,l,'assignment',task,'{}'),'22023');
  PERFORM pg_temp.ok099('Rejected replacement preserves version',(SELECT lesson_id=l FROM public.course_activities WHERE activity_id=task));
  PERFORM public.course_activity_save(t,c,l,8,'assignment',task,NULL);
  PERFORM pg_temp.ok099('Removed assignment detached',(SELECT lesson_id IS NULL AND retired_at IS NOT NULL FROM public.course_activities WHERE activity_id=task));
  PERFORM public.course_activity_save(t,c,l,9,'assignment',NULL,brief);
  PERFORM pg_temp.deny099('Draft quiz unavailable',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,1]',sc),'P0404');
  v:=public.course_publication(t,c,1,10,true,sc);
  PERFORM pg_temp.ok099('Activity-only lesson can publish',v->>'status'='published');
  PERFORM pg_temp.deny099('Published quiz cannot change',format('SELECT public.course_activity_save(%s,%L,%L,10,%L,%L,NULL)',t,c,l,'quiz',a),'P0409');
  PERFORM pg_temp.ok099('Overview excludes activities',public.course_overview(student,c,sc)::text NOT LIKE '%RGB%');
  PERFORM pg_temp.deny099('Unenrolled submission denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,1]',sc),'42501');
  PERFORM pg_temp.deny099('Owner preview cannot submit',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',t,c,l,a,attempt,'[0,1]',sc),'42501');
  PERFORM pg_temp.deny099('Suspended learner denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',suspended,c,l,a,attempt,'[0,1]',sc),'42501');
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(outsider,c,sc);
  v:=public.course_study(student,c,l,sc)->'lesson'->'activities';
  PERFORM pg_temp.ok099('Questions have choices but no answer keys',v->0->'questions'->0->'options'->>0='RGB' AND v::text NOT LIKE '%"correct"%');
  PERFORM pg_temp.ok099('No attempt initially',v->0->'summary'->>'attempts'='0');
  PERFORM pg_temp.deny099('Wrong lesson denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l2,a,attempt,'[0,1]',sc),'P0404');
  PERFORM pg_temp.deny099('Wrong scope denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,1]',sc||'x'),'P0404');
  FOREACH r IN ARRAY ARRAY['[]','[0]','[0,0,0]','[0,2]','[0,null]','[0,"1"]','{}'] LOOP
    PERFORM pg_temp.deny099('Reject answers '||r,format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,r,sc),'22023');
  END LOOP;
  v:=public.course_quiz_submit(student,c,l,a,attempt,'[0,0]',sc);
  PERFORM pg_temp.ok099('Half score below 70 percent',v->>'score'='1' AND v->>'points'='2' AND v->>'passed'='false');
  PERFORM pg_temp.ok099('Quiz response excludes answers',NOT (v ?| ARRAY['questions','answers','correct']));
  v:=public.course_quiz_submit(student,c,l,a,attempt,'[0,0]',sc);
  PERFORM pg_temp.ok099('Retry does not double count',v->'summary'->>'attempts'='1');
  PERFORM pg_temp.deny099('Same ID different answers denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,1]',sc),'P0409');
  v:=public.course_quiz_submit(student,c,l,a,gen_random_uuid(),'[0,1]',sc);
  PERFORM pg_temp.ok099('Retake passes',v->>'passed'='true' AND v->'summary'->>'best'='2' AND v->'summary'->>'attempts'='2');
  v:=public.course_quiz_submit(student,c,l,a,gen_random_uuid(),'[1,0]',sc);
  PERFORM pg_temp.ok099('Latest and best are separate',v->'summary'->>'latest'='0' AND v->'summary'->>'best'='2');
  v:=public.course_study(outsider,c,l,sc)->'lesson'->'activities';
  PERFORM pg_temp.ok099('Other enrolled learner cannot see scores',v->0->'summary'->>'attempts'='0');
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(t,student);
  PERFORM pg_temp.deny099('Blocked learner denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,0]',sc),'P0404');
  DELETE FROM public.user_blocks WHERE blocker_id=t AND blocked_id=student;
  PERFORM public.course_publication(t,c,2,10,false,sc);
  PERFORM pg_temp.deny099('Unpublished quiz denied',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,0]',sc),'P0404');
  fresh:=(public.course_activity_save(t,c,l,10,'quiz',a,quiz||'{"passPercent":50}'::jsonb)->>'activityId')::uuid;
  PERFORM pg_temp.ok099('New version preserves earlier attempts',fresh<>a AND (SELECT count(*) FROM public.course_quiz_attempts WHERE activity_id=a)=3);
  PERFORM public.course_publication(t,c,3,11,true,sc);
  PERFORM pg_temp.deny099('Retired version cannot be submitted',format('SELECT public.course_quiz_submit(%s,%L,%L,%L,%L,%L,%L)',student,c,l,a,attempt,'[0,0]',sc),'P0404');
  v:=public.course_quiz_submit(student,c,l,fresh,gen_random_uuid(),'[0,0]',sc);
  PERFORM pg_temp.ok099('Exact threshold passes on new version',v->>'passed'='true' AND v->'summary'->>'attempts'='1');
  FOREACH tab IN ARRAY ARRAY['public.course_activities','public.course_quiz_attempts'] LOOP
    PERFORM pg_temp.ok099('RLS enabled '||tab,(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
      PERFORM pg_temp.ok099('Direct access denied '||tab||' / '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE,REFERENCES'));
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    FOREACH fn IN ARRAY ARRAY['public.course_activity_save(bigint,uuid,uuid,integer,text,uuid,jsonb)','public.course_quiz_submit(bigint,uuid,uuid,uuid,uuid,jsonb,text)',
      'public.course_builder(bigint,uuid,uuid,text)','public.course_study(bigint,uuid,uuid,text)','public.course_publication(bigint,uuid,integer,integer,boolean,text)'] LOOP
      PERFORM pg_temp.ok099(fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.course_activity_valid(text,jsonb)','public.course_quiz_summary(uuid,bigint,text)','public.course_lesson_activities(uuid,bigint,text,boolean)'] LOOP
      PERFORM pg_temp.ok099('Private '||fn||' / '||r,NOT has_function_privilege(r,fn,'EXECUTE'));
    END LOOP;
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase099 ORDER BY n;
ROLLBACK;

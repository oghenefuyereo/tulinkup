-- Run against a staging database after 127, with an approved, available tutor.
-- No fixture changes persist. Existing Phase 100–103 assertions should also run.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.assert127(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Phase 127 failed: %',label; END IF; END;
$$;
CREATE FUNCTION pg_temp.deny127(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.assert127(actual=expected,stmt||' expected '||expected||', got '||actual);
END;
$$;
DO $$
DECLARE
 t bigint; student bigint:=990000000000+floor(random()*10000000)::bigint; peer bigint:=student+1;
 c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
 sc text:='https://fixture-'||c::text||'.invalid';
 dt timestamptz:=date_trunc('minute',clock_timestamp())+interval '10 minutes';
 task uuid; sub uuid:=gen_random_uuid(); retry uuid:=gen_random_uuid(); mid uuid; req uuid; ver uuid; v jsonb; role_name text;
 brief jsonb:='{"title":"Flyer","instructions":"Design a flyer","criteria":"Contrast","points":100}';
BEGIN
 SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id)
 AND NOT public.meeting_schedule_conflicts(u.id,dt,dt+interval '15 minutes') ORDER BY u.id LIMIT 1;
 IF t IS NULL THEN RAISE EXCEPTION 'An approved staging tutor must be available'; END IF;
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (student,'Phase9 learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
 (peer,'Phase9 peer',c::text||'-peer@example.invalid','fixture','student','active',now());
 PERFORM public.course_save_draft(t,c,0,'Phase9 course','A private fixture','Design','live','beginner');
 PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Module','description',''));
 PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Lesson','body',''));
 task:=(public.course_activity_save(t,c,l,3,'assignment',NULL,brief)->>'activityId')::uuid;
 PERFORM public.course_schedule_session(t,c,sc,4,l,dt,15);
 PERFORM pg_temp.assert127((public.course_gradebook(t,c,sc,0)->>'canEdit')::boolean,'draft policy available');
 PERFORM public.course_completion_policy(t,c,sc,70);
 PERFORM set_config('tulinkup.live_courses_ready','true',true);
 PERFORM public.course_publication(t,c,1,5,true,sc);
 PERFORM public.course_enrol(student,c,sc);
 PERFORM public.course_enrol(peer,c,sc);
 PERFORM pg_temp.deny127(format('SELECT public.course_completion_policy(%s,%L,%L,60)',t,c,sc),'P0409');
 PERFORM pg_temp.deny127(format('SELECT public.course_completion_policy(%s,%L,%L,60)',student,c,sc),'42501');
 PERFORM public.course_work(student,c,sc,'submit',task,sub,'Draft response',NULL,NULL);
 PERFORM public.course_work(t,c,sc,'grade',NULL,sub,'Revise and retry',NULL,69);
 v:=public.course_gradebook(student,c,sc,0);
 PERFORM pg_temp.assert127(jsonb_array_length(v->'items')=1 AND v#>>'{items,0,grades,0,state}'='not_passed','learner grade isolation and failing mark');
 PERFORM pg_temp.assert127(public.course_gradebook(peer,c,sc,0)#>>'{items,0,grades,0,state}'='not_started','peer cannot see grades');
 PERFORM pg_temp.assert127(jsonb_array_length(public.course_complete_lesson(student,c,l,sc)->'pending')=2,'grade and attendance required');
 PERFORM pg_temp.assert127((public.course_work(student,c,sc,'list',task,NULL,NULL,NULL,0)#>>'{items,0,canResubmit}')::boolean,'failing grade may retry');
 PERFORM public.course_work(student,c,sc,'submit',task,retry,'Improved submission',NULL,NULL);
 PERFORM public.course_work(t,c,sc,'grade',NULL,retry,'Passed',NULL,70);
 PERFORM pg_temp.assert127(public.course_gradebook(student,c,sc,0)#>>'{items,0,grades,0,state}'='passed','passing grade');
 PERFORM pg_temp.deny127(format('SELECT public.course_makeup(%s,%L,%L,%L,%L,NULL,NULL,%L,NULL,NULL,NULL)',student,c,sc,'request',l,'Too early'),'P0409');
 SELECT meeting_id INTO mid FROM public.course_live_sessions WHERE lesson_id=l;
 PERFORM public.meeting_room_action(t,mid,'start');
 PERFORM public.meeting_room_action(t,mid,'end');
 PERFORM public.meeting_room_reconcile(mid,true,true);
 PERFORM public.course_makeup(student,c,sc,'request',l,NULL,NULL,'Missed class',NULL,NULL,NULL);
 v:=public.course_makeup(t,c,sc,'list',NULL,NULL,NULL,NULL,NULL,NULL,0);
 req:=(v#>>'{items,0,requestId}')::uuid; ver:=(v#>>'{items,0,version}')::uuid;
 PERFORM pg_temp.assert127(jsonb_array_length(public.course_makeup(peer,c,sc,'list',NULL,NULL,NULL,NULL,NULL,NULL,0)->'items')=0,'make-up privacy');
 PERFORM pg_temp.deny127(format('SELECT public.course_makeup(%s,%L,%L,%L,NULL,%L,%L,%L,NULL,NULL,NULL)',student,c,sc,'complete',req,ver,'Fake'),'42501');
 PERFORM public.course_makeup(t,c,sc,'schedule',NULL,req,ver,'Arrange alternate class',dt+interval '30 minutes',15,NULL);
 PERFORM pg_temp.deny127(format('SELECT public.course_makeup(%s,%L,%L,%L,NULL,%L,%L,%L,NULL,NULL,NULL)',t,c,sc,'complete',req,ver,'Stale'),'P0409');
 SELECT version INTO ver FROM public.course_makeups WHERE request_id=req;
 PERFORM pg_temp.deny127(format('SELECT public.course_makeup(%s,%L,%L,%L,NULL,%L,%L,%L,NULL,NULL,NULL)',t,c,sc,'complete',req,ver,'Early'),'P0409');
 -- Simulate elapsed scheduled time; test only, never update directly in application.
 UPDATE public.course_makeups SET starts_at=now()-interval '2 hours' WHERE request_id=req;
 PERFORM public.course_makeup(t,c,sc,'complete',NULL,req,ver,'Confirmed attendance',NULL,NULL,NULL);
 PERFORM pg_temp.assert127(public.course_complete_lesson(student,c,l,sc)->>'certificateId' IS NOT NULL,'make-up unlocks certificate');
 PERFORM pg_temp.assert127(NOT EXISTS(SELECT 1 FROM public.course_live_attendance WHERE meeting_id=mid AND learner_id=student),'original attendance unchanged');
 PERFORM pg_temp.assert127(public.course_overview(student,c,sc)#>>'{sessions,0,makeupState}'='completed','agenda shows make-up');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  PERFORM pg_temp.assert127(NOT has_table_privilege(role_name,'public.course_makeups','SELECT,INSERT,UPDATE,DELETE'),'private table / '||role_name);
  PERFORM pg_temp.assert127(has_function_privilege(role_name,'public.course_gradebook(bigint,uuid,text,integer)','EXECUTE')=(role_name='tulinkup_backend'),'RPC role / '||role_name);
 END LOOP;
END;
$$;
SELECT 'Phase 127 assertions passed' AS result;
ROLLBACK;

-- Staging fixtures only. No notifications, provider calls or permanent learners.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase102(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok102(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase102(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny102(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok102(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
END;
$$;
DO $$
DECLARE
  t bigint; other_t bigint; student bigint:=990000000000+floor(random()*10000000)::bigint;
  outsider bigint:=student+1; suspended bigint:=student+2;
  c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
  sc text:='https://fixture-'||c::text||'.invalid';
  dt timestamptz:=date_trunc('minute',clock_timestamp())+interval '10 minutes'; dt2 timestamptz;
  quiz jsonb:='{"title":"Colour","instructions":"Choose one","passPercent":70,"questions":[{"prompt":"Colour model for screens?","options":["RGB","CMYK"],"correct":0},{"prompt":"Which format scales?","options":["JPEG","SVG"],"correct":1}]}';
  brief jsonb:='{"title":"Flyer","instructions":"Design a flyer","criteria":"Contrast and hierarchy","points":50}';
  a uuid; task uuid; attempt uuid:=gen_random_uuid(); fresh uuid; v jsonb; r text; fn text; tab text;
BEGIN
  SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id)
    AND NOT public.meeting_schedule_conflicts(u.id,dt,dt+interval '15 minutes') ORDER BY u.id LIMIT 1;
  IF t IS NULL THEN RAISE EXCEPTION 'Run when an approved staging tutor is free 10 to 25 minutes from now'; END IF;
  SELECT x INTO dt2 FROM generate_series(dt+interval '1 day',dt+interval '8 days',interval '1 hour') x
   WHERE NOT public.meeting_schedule_conflicts(t,x,x+interval '60 minutes') LIMIT 1;
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Activity learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
    (outsider,'Other learner',c::text||'-other@example.invalid','fixture','student','active',now()),
    (suspended,'Suspended',c::text||'-suspended@example.invalid','fixture','student','suspended',now());
  PERFORM public.course_save_draft(t,c,0,'Design','Create a flyer','Graphic Design','live','beginner');
  PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Design','description',''));
  PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Practice','body',''));
  PERFORM public.course_content_apply(t,c,3,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Review','body','Review notes'));
  PERFORM pg_temp.deny102('Live requires a session',format('SELECT public.course_publication(%s,%L,1,4,true,%L)',t,c,sc),'P0413');
  PERFORM pg_temp.deny102('Learner cannot schedule',format('SELECT public.course_schedule_session(%s,%L,%L,4,%L,%L,15)',student,c,sc,l,dt),'42501');
  PERFORM pg_temp.deny102('Stale draft',format('SELECT public.course_schedule_session(%s,%L,%L,3,%L,%L,15)',t,c,sc,l,dt),'P0409');
  PERFORM pg_temp.deny102('Duration bound',format('SELECT public.course_schedule_session(%s,%L,%L,4,%L,%L,121)',t,c,sc,l,dt),'22023');
  PERFORM public.course_schedule_session(t,c,sc,4,l,dt,15);
  PERFORM pg_temp.deny102('Overlap',format('SELECT public.course_schedule_session(%s,%L,%L,5,%L,%L,15)',t,c,sc,l2,dt),'P0410');
  PERFORM public.course_schedule_session(t,c,sc,5,l2,dt2,60);
  PERFORM pg_temp.ok102('Draft agenda',jsonb_array_length(public.course_builder(t,c,l,sc)->'sessions')=2);
  PERFORM set_config('tulinkup.live_courses_ready','false',true);
  PERFORM pg_temp.deny102('Video prerequisite',format('SELECT public.course_publication(%s,%L,1,6,true,%L)',t,c,sc),'P0414');
  PERFORM set_config('tulinkup.live_courses_ready','true',true);
  PERFORM public.course_publication(t,c,1,6,true,sc);
  SELECT meeting_id INTO a FROM public.course_live_sessions WHERE lesson_id=l;
  SELECT meeting_id INTO task FROM public.course_live_sessions WHERE lesson_id=l2;
  PERFORM pg_temp.ok102('Two distinct rooms',a<>task);
  PERFORM pg_temp.ok102('Host notices',(SELECT count(*)=2 FROM public.meeting_notification_jobs WHERE scope=sc AND event_type='meeting_scheduled'));
  v:=public.course_overview(outsider,c,sc);
  PERFORM pg_temp.ok102('Schedule visible, room private',jsonb_array_length(v->'sessions')=2 AND NOT ((v#>'{sessions,0}') ? 'meetingId'));
  PERFORM pg_temp.deny102('Wrong scope',format('SELECT public.course_enrol(%s,%L,%L)',student,c,'https://other.invalid'),'P0404');
  PERFORM pg_temp.deny102('Owner enrolment rejected',format('SELECT public.course_enrol(%s,%L,%L)',t,c,sc),'P0409');
  INSERT INTO public.meeting_meetings(host_id,title,meeting_type,meeting_mode,starts_at,ends_at)
    VALUES(outsider,'Conflict','scheduled','one_on_one',dt2,dt2+interval '15 minutes');
  PERFORM pg_temp.deny102('Second session conflict',format('SELECT public.course_enrol(%s,%L,%L)',outsider,c,sc),'P0410');
  PERFORM pg_temp.ok102('No partial booking',NOT EXISTS(SELECT 1 FROM public.course_enrolments WHERE learner_id=outsider)
    AND NOT EXISTS(SELECT 1 FROM public.meeting_participants WHERE user_id=outsider));
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(student,c,sc);
  PERFORM pg_temp.ok102('All dates reserved once',(SELECT count(*)=2 FROM public.meeting_participants WHERE user_id=student AND participant_status='accepted'));
  PERFORM pg_temp.ok102('Two confirmations',(SELECT count(*)=2 FROM public.meeting_notification_jobs WHERE scope=sc AND event_type='meeting_join_confirmed'));
  v:=public.course_overview(student,c,sc);
  PERFORM pg_temp.ok102('Room visible without roster',v#>>'{sessions,0,meetingId}'=a::text AND NOT ((v#>'{sessions,0}') ? 'roster'));
  PERFORM pg_temp.ok102('No early attendance',public.course_record_attendance(a,ARRAY[student],sc)=0);
  PERFORM pg_temp.deny102('No generic invitation',format('INSERT INTO public.meeting_participants(meeting_id,user_id) VALUES(%L,%s)',a,outsider),'P0409');
  PERFORM pg_temp.deny102('No generic cancel',format('SELECT public.meeting_cancel(%s,%L)',t,a),'P0409');
  PERFORM public.meeting_room_action(t,a,'start');
  PERFORM pg_temp.ok102('Member joins',public.meeting_room_can_join(student,a));
  PERFORM pg_temp.ok102('Outsider denied',NOT public.meeting_room_can_join(outsider,a));
  PERFORM pg_temp.deny102('Late enrolment closed',format('SELECT public.course_enrol(%s,%L,%L)',outsider,c,sc),'P0411');
  PERFORM pg_temp.deny102('Active session protected',format('SELECT public.course_publication(%s,%L,2,6,false,%L)',t,c,sc),'P0412');
  PERFORM pg_temp.ok102('Wrong attendance scope',public.course_record_attendance(a,ARRAY[student],'https://other.invalid')=0);
  PERFORM pg_temp.ok102('Authorized attendee only',public.course_record_attendance(a,ARRAY[student,outsider,t],sc)=1);
  PERFORM pg_temp.ok102('No duplicate attendance',public.course_record_attendance(a,ARRAY[student],sc)=0);
  PERFORM pg_temp.ok102('Tutor roster',public.course_overview(t,c,sc)#>>'{sessions,0,roster,0,joinedAt}' IS NOT NULL);
  PERFORM pg_temp.ok102('Live completion held',public.course_complete_lesson(student,c,l,sc) ? 'pending');
  PERFORM public.meeting_room_action(t,a,'end');
  PERFORM public.meeting_room_reconcile(a,true,true);
  PERFORM pg_temp.ok102('Attendance releases lesson',NOT (public.course_complete_lesson(student,c,l,sc) ? 'pending'));
  PERFORM public.course_publication(t,c,2,6,false,sc);
  PERFORM pg_temp.ok102('Completed room preserved',(SELECT status='completed' FROM public.meeting_meetings WHERE meeting_id=a));
  PERFORM pg_temp.ok102('Future room cancelled',(SELECT status='cancelled' FROM public.meeting_meetings WHERE meeting_id=task));
  UPDATE public.learning_courses SET format='hybrid' WHERE course_id=c;
  PERFORM pg_temp.deny102('Hybrid requires ready video',format('SELECT public.course_publication(%s,%L,3,6,true,%L)',t,c,sc),'P0413');
  INSERT INTO public.course_media(media_id,lesson_id,scope,kind,title,size_bytes,state,upload_id,asset_id,playback_id,duration_seconds,expires_at,next_check_at)
   VALUES(attempt,l2,sc,'video','Practice',1234,'ready',c::text,c::text,c::text,60,now()+interval '1 day',now());
  PERFORM public.course_publication(t,c,3,6,true,sc);
  SELECT meeting_id INTO fresh FROM public.course_live_sessions WHERE lesson_id=l2;
  PERFORM pg_temp.ok102('Hybrid restores member in new room',fresh<>task AND public.meeting_can_access(student,fresh));
  FOREACH tab IN ARRAY ARRAY['public.course_live_sessions','public.course_live_attendance'] LOOP
   PERFORM pg_temp.ok102(tab||' RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
   FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.ok102(tab||' private / '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE'));
   END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   FOREACH fn IN ARRAY ARRAY['course_schedule_session','course_record_attendance','course_session_guard','course_live_agenda','course_live_settings','course_sync_sessions'] LOOP
    PERFORM pg_temp.ok102(fn||' / '||r,has_function_privilege(r,('public.'||fn)::regproc,'EXECUTE')=(r='tulinkup_backend' AND fn IN ('course_schedule_session','course_record_attendance')));
   END LOOP;
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE failed text;
BEGIN
 SELECT string_agg(test_name,', ' ORDER BY n) INTO failed FROM pg_temp.phase102 WHERE result<>'PASS';
 IF failed IS NOT NULL THEN RAISE EXCEPTION 'Verification failed %',failed; END IF;
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase102 ORDER BY n;
ROLLBACK;

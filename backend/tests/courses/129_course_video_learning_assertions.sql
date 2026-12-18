-- Rollback-only staging fixture, no real provider video or external calls.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok129(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Phase 129 failed: %',label; END IF; END;
$$;
CREATE FUNCTION pg_temp.deny129(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.ok129(actual=expected,stmt||' expected '||expected||', got '||actual);
END;
$$;
DO $$
DECLARE
 t bigint; student bigint:=991000000000+floor(random()*10000000)::bigint; peer bigint:=student+1;
 c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); video uuid:=gen_random_uuid();
 sc text:='https://fixture-'||c::text||'.invalid';
 task uuid; sub uuid:=gen_random_uuid(); v jsonb; role_name text;
 cap jsonb:=jsonb_build_object('language','en','kind','captions','label','English','vtt',E'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n');
 brief jsonb:='{"title":"Project","instructions":"Submit your work","criteria":"Clarity","points":100}';
BEGIN
 SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 1;
 IF t IS NULL THEN RAISE EXCEPTION 'An approved staging tutor is required'; END IF;
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (student,'Phase11 learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
 (peer,'Phase11 outsider',c::text||'-peer@example.invalid','fixture','student','active',now());
 PERFORM public.course_save_draft(t,c,0,'Phase11 course','Private fixture','Design','self_paced','beginner');
 PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Module','description',''));
 PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Lesson','body',''));
 task:=(public.course_activity_save(t,c,l,3,'assignment',NULL,brief)->>'activityId')::uuid;
 PERFORM public.course_completion_policy(t,c,sc,70);
 -- Synthetic ready media record (rolled back; no Mux requests).
 INSERT INTO public.course_media(media_id,lesson_id,scope,kind,title,size_bytes,state,upload_id,asset_id,playback_id,duration_seconds,expires_at,next_check_at)
 VALUES(video,l,sc,'video','Fixture',100,'ready',gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text,100,now(),now());
 PERFORM pg_temp.deny129(format('SELECT public.course_video_learning(%s,%L,%L,%L,%L,%L,%L)',student,c,l,video,sc,'caption_set',cap),'42501');
 PERFORM public.course_video_learning(t,c,l,video,sc,'caption_set',cap);
 PERFORM public.course_video_learning(t,c,l,video,sc,'caption_set',cap);
 PERFORM pg_temp.ok129(jsonb_array_length(public.course_video_learning(t,c,l,video,sc,'caption_list','{}')->'tracks')=1,'caption retry upsert');
 PERFORM public.course_publication(t,c,1,4,true,sc);
 PERFORM public.course_enrol(student,c,sc);
 PERFORM pg_temp.deny129(format('SELECT public.course_video_learning(%s,%L,%L,%L,%L,%L,%L)',peer,c,l,video,sc,'study','{}'),'42501');
 PERFORM pg_temp.deny129(format('SELECT public.course_video_learning(%s,%L,%L,%L,%L,%L,%L)',student,c,l,video,sc||'x','study','{}'),'P0404');
 PERFORM pg_temp.ok129(public.course_video_learning(student,c,l,video,sc,'study','{}')#>>'{tracks,0,label}'='English','private track playback');
 PERFORM pg_temp.deny129(format('SELECT public.course_video_learning(%s,%L,%L,%L,%L,%L,%L)',t,c,l,video,sc,'save','{"position":20,"ranges":[[0,20]],"finish":false}'),'42501');
 v:=public.course_video_learning(student,c,l,video,sc,'save','{"position":40,"ranges":[[0,40]],"finish":false}');
 PERFORM pg_temp.ok129(v->>'watchedPercent'='40','checkpoint saved');
 PERFORM pg_temp.ok129(public.course_video_learning(student,c,l,video,sc,'study','{}')->>'position' IN ('40','40.000'),'resume position');
 v:=public.course_video_learning(student,c,l,video,sc,'save','{"position":60,"ranges":[[30,60]],"finish":false}');
 PERFORM pg_temp.ok129(v->>'watchedPercent'='60','merge overlapping ranges');
 v:=public.course_video_learning(student,c,l,video,sc,'save','{"position":100,"ranges":[[99,100]],"finish":true}');
 PERFORM pg_temp.ok129(v->'completion'='null'::jsonb,'seek not automatic completion');
 v:=public.course_video_learning(student,c,l,video,sc,'save','{"position":100,"ranges":[[60,100]],"finish":true}');
 PERFORM pg_temp.ok129(jsonb_array_length(v#>'{completion,pending}')=1,'Phase 9 assessment still blocks completion');
 PERFORM public.course_work(student,c,sc,'submit',task,sub,'Work',NULL,NULL);
 PERFORM public.course_work(t,c,sc,'grade',NULL,sub,'Passed',NULL,70);
 v:=public.course_video_learning(student,c,l,video,sc,'save','{"position":100,"ranges":[],"finish":true}');
 PERFORM pg_temp.ok129(v#>>'{completion,certificateId}' IS NOT NULL,'completion after passing assessment');
 PERFORM public.course_video_learning(student,c,l,video,sc,'save','{"position":100,"ranges":[],"finish":true}');
 PERFORM pg_temp.ok129((SELECT count(*)=1 FROM public.in_app_notifications WHERE event_type='course_completed' AND course_id=c AND recipient_user_id=student AND scope=sc),'Phase 10 completion once');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  PERFORM pg_temp.ok129(NOT has_table_privilege(role_name,'public.course_video_progress','SELECT,INSERT,UPDATE,DELETE'),'private progress / '||role_name);
  PERFORM pg_temp.ok129(NOT has_table_privilege(role_name,'public.course_video_captions','SELECT,INSERT,UPDATE,DELETE'),'private captions / '||role_name);
  PERFORM pg_temp.ok129(has_function_privilege(role_name,'public.course_video_learning(bigint,uuid,uuid,uuid,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'private RPC / '||role_name);
 END LOOP;
END;
$$;
SELECT 'Phase 129 assertions passed' AS result;
ROLLBACK;

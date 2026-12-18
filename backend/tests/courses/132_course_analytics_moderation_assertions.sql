-- Rollback-only staging fixture. Requires approved tutor and active super administrator.
-- Does not contact providers or invoke real live-class scheduling.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok132(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Phase 132 failed: %',label; END IF; END;
$$;
CREATE FUNCTION pg_temp.deny132(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.ok132(actual=expected,stmt||' expected '||expected||', got '||actual);
END;
$$;
DO $$
DECLARE
 t bigint; admin_id bigint; learner bigint:=994000000000+floor(random()*10000000)::bigint; outsider bigint:=learner+1;
 c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); task uuid; sub uuid:=gen_random_uuid();
 sc text:='https://fixture-'||c::text||'.invalid'; v jsonb; info jsonb; rid uuid; role_name text; tab text;
 brief jsonb:='{"title":"Project","instructions":"Submit your work","criteria":"Clarity","points":100}';
BEGIN
 SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 1;
 SELECT u.id INTO admin_id FROM public.users u JOIN public.admin_access a ON a.user_id=u.id WHERE u.role='admin' AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND a.tier='super_admin' ORDER BY u.id LIMIT 1;
 IF t IS NULL OR admin_id IS NULL THEN RAISE EXCEPTION 'Approved staging tutor and active Super Administrator required'; END IF;
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (learner,'Phase14 learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
 (outsider,'Phase14 outsider',c::text||'-outsider@example.invalid','fixture','student','active',now());
 PERFORM public.course_save_draft(t,c,0,'Phase14 course','Private fixture','Design','self_paced','beginner');
 PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Module','description',''));
 PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Lesson','body','Notes'));
 task:=(public.course_activity_save(t,c,l,3,'assignment',NULL,brief)->>'activityId')::uuid;
 PERFORM public.course_completion_policy(t,c,sc,70);
 PERFORM pg_temp.deny132(format('SELECT public.course_publication(%s,%L,1,4,true,%L)',t,c,sc),'P0415');
 PERFORM public.course_owner_moderation(t,c,sc,'submit');
 info:=public.course_admin(admin_id,sc,'detail',jsonb_build_object('courseId',c,'offset',0));
 PERFORM pg_temp.ok132(info->>'state'='pending' AND info->>'reviewCurrent'='true','pending review');
 PERFORM pg_temp.ok132(public.course_admin(admin_id,sc,'lesson',jsonb_build_object('courseId',c,'lessonId',l))->>'body'='Notes','admin lesson inspection');
 PERFORM pg_temp.deny132(format('SELECT public.course_admin(%s,%L,%L,%L)',learner,sc,'detail',jsonb_build_object('courseId',c,'offset',0)),'42501');
 PERFORM public.course_marketplace(t,c,sc,'thumbnail','{"thumbnail":"YWJj"}');
 PERFORM pg_temp.deny132(format('SELECT public.course_admin(%s,%L,%L,%L)',admin_id,sc,'approve',jsonb_build_object('courseId',c,'expectedState','pending','fingerprint',info->>'fingerprint','note','Reviewed')),'P0409');
 PERFORM pg_temp.ok132(public.course_owner_moderation(t,c,sc,'status')->>'state'='changes_required','marketplace edit invalidates review');
 PERFORM public.course_owner_moderation(t,c,sc,'submit');
 info:=public.course_admin(admin_id,sc,'detail',jsonb_build_object('courseId',c,'offset',0));
 PERFORM public.course_admin(admin_id,sc,'approve',jsonb_build_object('courseId',c,'expectedState','pending','fingerprint',info->>'fingerprint','note','Reviewed'));
 PERFORM pg_temp.ok132(public.course_owner_moderation(t,c,sc,'status')->>'state'='approved','approved draft');
 PERFORM public.course_publication(t,c,1,4,true,sc);
 PERFORM public.course_enrol(learner,c,sc);
 PERFORM public.course_work(learner,c,sc,'submit',task,sub,'Work',NULL,NULL);
 PERFORM public.course_work(t,c,sc,'grade',NULL,sub,'Passed',NULL,80);
 PERFORM public.course_complete_lesson(learner,c,l,sc);
 v:=public.course_analytics(t,c,sc);
 PERFORM pg_temp.ok132(v->>'enrolled'='1' AND v->>'completed'='1' AND v->>'passed'='1' AND (v->>'averageGrade')::numeric=80,'analytics reconciles with gradebook and completion');
 PERFORM pg_temp.deny132(format('SELECT public.course_analytics(%s,%L,%L)',learner,c,sc),'42501');
 PERFORM public.course_report(outsider,c,sc,'misleading','Concern');
 PERFORM public.course_report(outsider,c,sc,'misleading','Concern');
 v:=public.course_admin(admin_id,sc,'reports',jsonb_build_object('courseId',c,'offset',0));
 PERFORM pg_temp.ok132(jsonb_array_length(v->'items')=1 AND NOT (v#>'{items,0}'?'reporterId'),'unique confidential report');
 rid:=(v#>>'{items,0,reportId}')::uuid;
 PERFORM public.course_admin(admin_id,sc,'resolve',jsonb_build_object('courseId',c,'reportId',rid,'note','Reviewed concern'));
 PERFORM pg_temp.ok132(public.course_admin(admin_id,sc,'reports',jsonb_build_object('courseId',c,'offset',0))#>>'{items,0,state}'='resolved','report resolved');
 info:=public.course_admin(admin_id,sc,'detail',jsonb_build_object('courseId',c,'offset',0));
 PERFORM pg_temp.deny132(format('SELECT public.course_admin(%s,%L,%L,%L)',admin_id,sc||'x','detail',jsonb_build_object('courseId',c,'offset',0)),'P0404');
 PERFORM public.course_admin(admin_id,sc,'suspend',jsonb_build_object('courseId',c,'expectedState','published','fingerprint',info->>'fingerprint','note','Policy review'));
 PERFORM pg_temp.deny132(format('SELECT public.course_overview(%s,%L,%L)',learner,c,sc),'P0404');
 PERFORM pg_temp.deny132(format('SELECT public.course_owner_moderation(%s,%L,%L,%L)',t,c,sc,'submit'),'P0409');
 PERFORM pg_temp.deny132(format('SELECT public.course_publication(%s,%L,3,4,true,%L)',t,c,sc),'P0415');
 info:=public.course_admin(admin_id,sc,'detail',jsonb_build_object('courseId',c,'offset',0));
 PERFORM public.course_admin(admin_id,sc,'restore',jsonb_build_object('courseId',c,'expectedState','suspended','fingerprint',info->>'fingerprint','note','Restored for review'));
 PERFORM pg_temp.ok132(public.course_owner_moderation(t,c,sc,'status')->>'state'='unpublished','restore does not publish');
 PERFORM pg_temp.ok132(public.course_analytics(t,c,sc)->>'completed'='1','learner completion preserved');
 PERFORM pg_temp.ok132(jsonb_array_length(public.course_admin(admin_id,sc,'history',jsonb_build_object('courseId',c,'offset',0))->'items')>=6,'decision history');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH tab IN ARRAY ARRAY['course_moderation','course_reports','course_moderation_events'] LOOP
   PERFORM pg_temp.ok132(NOT has_table_privilege(role_name,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE'),'private table / '||role_name);
  END LOOP;
  PERFORM pg_temp.ok132(has_function_privilege(role_name,'public.course_admin(bigint,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'private RPC / '||role_name);
 END LOOP;
END;
$$;
SELECT 'Phase 132 assertions passed' AS result;
ROLLBACK;

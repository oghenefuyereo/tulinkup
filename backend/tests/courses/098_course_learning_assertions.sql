-- Isolated staging fixture. No provider calls, emails or permanent test records.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase098(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok098(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase098(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny098(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok098(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
END;
$$;
DO $$
DECLARE
  t bigint; other_t bigint; student bigint:=980000000000+floor(random()*10000000)::bigint;
  unverified bigint:=student+1; suspended bigint:=student+2; outsider bigint:=student+3;
  c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
  file_id uuid:=gen_random_uuid(); sc text:='https://fixture-'||c::text||'.invalid';
  v jsonb; w jsonb; r text; fn text; k integer; tab_id uuid; mid uuid; lid uuid;
BEGIN
  SELECT min(id),max(id) INTO t,other_t FROM (SELECT u.id FROM public.users u
    WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 2) x;
  IF t IS NULL OR t=other_t THEN RAISE EXCEPTION 'Two approved staging tutors needed'; END IF;
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Learning fixture',c::text||'-learner@example.invalid','fixture','student','active',now()),
    (unverified,'Unverified',c::text||'-unverified@example.invalid','fixture','student','active',NULL),
    (suspended,'Suspended',c::text||'-suspended@example.invalid','fixture','student','suspended',now()),
    (outsider,'Other learner',c::text||'-other@example.invalid','fixture','student','active',now());
  PERFORM public.course_save_draft(t,c,0,'Design basics','Design a flyer','Graphic Design','self_paced','beginner');
  PERFORM pg_temp.ok098('Draft absent from discovery',public.course_catalog(student,sc,'discover','','',0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.deny098('Draft overview private',format('SELECT public.course_overview(%s,%L,%L)',student,c,sc),'P0404');
  PERFORM pg_temp.deny098('Draft enrolment denied',format('SELECT public.course_enrol(%s,%L,%L)',student,c,sc),'P0404');
  PERFORM pg_temp.deny098('Empty draft cannot publish',format('SELECT public.course_publication(%s,%L,1,1,true,%L)',t,c,sc),'P0422');
  PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Introduction','description',''));
  PERFORM pg_temp.deny098('Module needs lesson',format('SELECT public.course_publication(%s,%L,1,2,true,%L)',t,c,sc),'P0422');
  PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Layout','body',''));
  PERFORM pg_temp.deny098('Blank lesson cannot publish',format('SELECT public.course_publication(%s,%L,1,3,true,%L)',t,c,sc),'P0422');
  PERFORM public.course_content_apply(t,c,3,'lesson_edit',jsonb_build_object('lessonId',l,'title','Layout','body','Private lesson notes'));
  PERFORM public.course_content_apply(t,c,4,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Colour','body',''));
  PERFORM public.course_content_apply(t,c,5,'link_add',jsonb_build_object('lessonId',l,'linkId',gen_random_uuid(),'title','Workbook','url','https://example.invalid/private'));
  INSERT INTO public.course_media(media_id,lesson_id,scope,kind,title,size_bytes,object_key,expires_at,next_check_at)
    VALUES(file_id,l2,sc,'pdf','File',100,c::text||'/'||l2::text||'/'||file_id::text||'.pdf',now()+interval '5 minutes',now()+interval '5 minutes');
  PERFORM pg_temp.deny098('Unfinished upload cannot publish',format('SELECT public.course_publication(%s,%L,1,6,true,%L)',t,c,sc),'P0422');
  PERFORM public.course_media_attach(t,c,l2,file_id,sc,NULL);
  PERFORM pg_temp.deny098('Student cannot publish',format('SELECT public.course_publication(%s,%L,1,6,true,%L)',student,c,sc),'42501');
  PERFORM pg_temp.deny098('Other tutor cannot publish',format('SELECT public.course_publication(%s,%L,1,6,true,%L)',other_t,c,sc),'P0404');
  PERFORM pg_temp.deny098('Stale metadata fails',format('SELECT public.course_publication(%s,%L,2,6,true,%L)',t,c,sc),'P0409');
  PERFORM pg_temp.deny098('Stale outline fails',format('SELECT public.course_publication(%s,%L,1,5,true,%L)',t,c,sc),'P0409');
  PERFORM pg_temp.deny098('Other scope cannot publish private media',format('SELECT public.course_publication(%s,%L,1,6,true,%L)',t,c,sc||'x'),'P0422');
  v:=public.course_publication(t,c,1,6,true,sc);
  PERFORM pg_temp.ok098('Publish advances revision',v->>'status'='published' AND v->>'revision'='2');
  PERFORM pg_temp.deny098('Draft status path cannot bypass unpublish',format('SELECT public.course_set_draft_status(%s,%L,2,%L)',t,c,'draft'),'P0409');
  PERFORM pg_temp.deny098('Content frozen during publication',format('SELECT public.course_builder(%s,%L,NULL,%L)',t,c,sc),'P0409');
  PERFORM pg_temp.deny098('Ready material protected while published',format('SELECT public.course_media_remove(%s,%L,%L,%L,%L)',t,c,l2,file_id,sc),'P0409');
  PERFORM pg_temp.deny098('Unverified learner denied',format('SELECT public.course_overview(%s,%L,%L)',unverified,c,sc),'42501');
  PERFORM pg_temp.deny098('Suspended learner denied',format('SELECT public.course_enrol(%s,%L,%L)',suspended,c,sc),'42501');
  PERFORM pg_temp.deny098('Wrong scope overview denied',format('SELECT public.course_overview(%s,%L,%L)',student,c,sc||'other'),'P0404');
  PERFORM pg_temp.deny098('Owner cannot enrol',format('SELECT public.course_enrol(%s,%L,%L)',t,c,sc),'P0409');
  PERFORM pg_temp.deny098('Unenrolled learner cannot read notes',format('SELECT public.course_study(%s,%L,NULL,%L)',student,c,sc),'42501');
  PERFORM pg_temp.deny098('Unenrolled learner cannot sign media',format('SELECT public.course_study_media(%s,%L,%L,%L,%L)',student,c,l2,file_id,sc),'42501');
  v:=public.course_overview(student,c,sc);
  PERFORM pg_temp.ok098('Overview shows outline and counts',v->'modules'->0->'lessons'->0->>'title'='Layout' AND v->'course'->>'lessonCount'='2' AND v->'course'->>'moduleCount'='1');
  PERFORM pg_temp.ok098('Overview excludes notes, links, media paths and account details',
    v::text NOT LIKE '%Private lesson notes%' AND v::text NOT LIKE '%example.invalid/private%' AND v::text NOT LIKE '%'||file_id::text||'%'
    AND NOT (v->'course' ?| ARRAY['email','password_hash','revision','enrolmentCount','tutorId']));
  v:=public.course_catalog(student,sc,'discover','gRaPhIc','beginner',0);
  PERFORM pg_temp.ok098('Subject search and difficulty match',v->'courses'->0->>'courseId'=c::text);
  PERFORM pg_temp.ok098('Difficulty exclusion',public.course_catalog(student,sc,'discover','','advanced',0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.ok098('Library initially empty',public.course_catalog(student,sc,'learning','','',0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.ok098('Tutor can preview without enrolment',public.course_study(t,c,NULL,sc)->'lesson'->>'lessonId'=l::text);
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(student,c,sc);
  PERFORM pg_temp.ok098('Duplicate requests create one enrolment',(SELECT count(*) FROM public.course_enrolments WHERE course_id=c)=1);
  PERFORM pg_temp.ok098('Learner sees own course',public.course_catalog(student,sc,'learning','','',0)->'courses'->0->>'enrolled'='true');
  PERFORM pg_temp.ok098('Other account library empty',public.course_catalog(outsider,sc,'learning','','',0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.ok098('Tutor sees enrolment count',public.course_catalog(t,sc,'teaching','','',0)->'courses'->0->>'enrolmentCount'='1');
  PERFORM pg_temp.ok098('Other tutor cannot list tutor workspace',public.course_catalog(other_t,sc,'teaching','','',0)->'courses'='[]'::jsonb);
  v:=public.course_study(student,c,NULL,sc);
  PERFORM pg_temp.ok098('First lesson shows notes and resource',v->'lesson'->>'body'='Private lesson notes' AND v->'lesson'->'links'->0->>'title'='Workbook');
  v:=public.course_study(student,c,l2,sc);
  PERFORM pg_temp.ok098('Media metadata excludes storage keys',v->'lesson'->'media'->0->>'mediaId'=file_id::text AND NOT (v->'lesson'->'media'->0 ?| ARRAY['objectKey','playbackId','assetId']));
  PERFORM pg_temp.ok098('Resume returns last opened lesson',public.course_study(student,c,NULL,sc)->'lesson'->>'lessonId'=l2::text);
  PERFORM pg_temp.ok098('Enrolled viewer can request exact media',public.course_study_media(student,c,l2,file_id,sc)->>'kind'='pdf');
  PERFORM pg_temp.deny098('Wrong lesson file denied',format('SELECT public.course_study_media(%s,%L,%L,%L,%L)',student,c,l,file_id,sc),'P0404');
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(student,t);
  PERFORM pg_temp.deny098('Learner block revokes study',format('SELECT public.course_study(%s,%L,NULL,%L)',student,c,sc),'P0404');
  DELETE FROM public.user_blocks WHERE blocker_id=student AND blocked_id=t;
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(t,student);
  PERFORM pg_temp.ok098('Tutor block hides library',public.course_catalog(student,sc,'learning','','',0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.deny098('Block revokes media signing',format('SELECT public.course_study_media(%s,%L,%L,%L,%L)',student,c,l2,file_id,sc),'P0404');
  DELETE FROM public.user_blocks WHERE blocker_id=t AND blocked_id=student;
  PERFORM pg_temp.deny098('Other tutor cannot unpublish',format('SELECT public.course_publication(%s,%L,2,6,false,%L)',other_t,c,sc),'P0404');
  PERFORM public.course_publication(t,c,2,6,false,sc);
  PERFORM pg_temp.deny098('Unpublished course stops learner access',format('SELECT public.course_study(%s,%L,NULL,%L)',student,c,sc),'P0404');
  PERFORM pg_temp.ok098('Unpublishing retains enrolment',(SELECT count(*) FROM public.course_enrolments WHERE course_id=c)=1);
  PERFORM public.course_publication(t,c,3,6,true,sc);
  PERFORM pg_temp.ok098('Republish restores last lesson',public.course_study(student,c,NULL,sc)->'lesson'->>'lessonId'=l2::text);
  FOR k IN 1..12 LOOP
    tab_id:=gen_random_uuid();mid:=gen_random_uuid();lid:=gen_random_uuid();
    PERFORM public.course_save_draft(t,tab_id,0,'Page fixture '||k,'Description','Design','self_paced','all');
    PERFORM public.course_content_apply(t,tab_id,1,'module_add',jsonb_build_object('moduleId',mid,'title','Module','description',''));
    PERFORM public.course_content_apply(t,tab_id,2,'lesson_add',jsonb_build_object('moduleId',mid,'lessonId',lid,'title','Lesson','body','Text'));
    PERFORM public.course_publication(t,tab_id,1,3,true,sc);
  END LOOP;
  v:=public.course_catalog(student,sc,'discover','','',0);
  w:=public.course_catalog(student,sc,'discover','','',12);
  PERFORM pg_temp.ok098('Pagination bounds and continuation',jsonb_array_length(v->'courses')=12 AND v->>'hasMore'='true' AND jsonb_array_length(w->'courses')=1 AND w->>'hasMore'='false');
  PERFORM pg_temp.deny098('Cross-course lesson ID denied',format('SELECT public.course_study(%s,%L,%L,%L)',student,c,lid,sc),'P0404');
  PERFORM pg_temp.ok098('Enrolment RLS enabled',(SELECT relrowsecurity FROM pg_class WHERE oid='public.course_enrolments'::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.ok098('No direct enrolment access / '||r,
      NOT has_table_privilege(r,'public.course_enrolments','SELECT,INSERT,UPDATE,DELETE,REFERENCES,TRUNCATE,TRIGGER')
      AND NOT has_any_column_privilege(r,'public.course_enrolments','SELECT,INSERT,UPDATE,REFERENCES'));
    FOREACH fn IN ARRAY ARRAY['public.course_publication(bigint,uuid,integer,integer,boolean,text)','public.course_catalog(bigint,text,text,text,text,integer)',
      'public.course_overview(bigint,uuid,text)','public.course_enrol(bigint,uuid,text)','public.course_study(bigint,uuid,uuid,text)',
      'public.course_study_media(bigint,uuid,uuid,uuid,text)'] LOOP
      PERFORM pg_temp.ok098(fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.course_require_reader(bigint,text)','public.course_visible(bigint,bigint)',
      'public.course_readable(bigint,uuid,text,boolean)','public.course_card(public.learning_courses,bigint)'] LOOP
      PERFORM pg_temp.ok098('Restricted '||fn||' / '||r,NOT has_function_privilege(r,fn,'EXECUTE'));
    END LOOP;
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase098 ORDER BY n;
ROLLBACK;

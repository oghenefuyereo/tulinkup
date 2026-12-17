-- STAGING only. Fixtures use a unique worker scope and intentionally roll back.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE course_097_results(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.course097_assert(p_name text,p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.course_097_results(test_name,result) VALUES(p_name,CASE WHEN p_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.course097_expect(p_name text,p_statement text,p_code text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE p_statement; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.course097_assert(p_name||CASE WHEN actual<>p_code THEN ' (expected '||p_code||', got '||actual||')' ELSE '' END,actual=p_code);
END;
$$;
DO $$
DECLARE
  tutors bigint[]; t bigint; other_t bigint;
  student bigint:=970000000000+floor(random()*10000000)::bigint;
  stamp text:=gen_random_uuid()::text;
  sc text:='https://fixture-'||stamp||'.invalid';
  c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); mo uuid:=gen_random_uuid();
  l1 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid(); lo uuid:=gen_random_uuid(); li uuid:=gen_random_uuid();
  video uuid:=gen_random_uuid(); video2 uuid:=gen_random_uuid(); pdf uuid:=gen_random_uuid(); expired uuid:=gen_random_uuid();
  v jsonb; j jsonb; token uuid; r text; fn text; tab text; p jsonb;
BEGIN
  SELECT array_agg(id ORDER BY id) INTO tutors FROM (
    SELECT DISTINCT u.id FROM public.users u JOIN public.tutor_profiles tp ON tp.user_id=u.id
    WHERE u.role='tutor' AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND tp.approval_status='approved'
    ORDER BY u.id LIMIT 2
  ) eligible;
  IF coalesce(cardinality(tutors),0)<2 THEN RAISE EXCEPTION 'Need two approved and verified staging tutors.'; END IF;
  t:=tutors[1];other_t:=tutors[2];
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE
    VALUES(student,'Fixture learner',stamp||'@example.invalid','fixture-not-a-password','student','active',now());
  PERFORM public.course_save_draft(t,c,0,'Content fixture','','Design','self_paced','all');
  PERFORM public.course_save_draft(other_t,c2,0,'Foreign fixture','','Design','hybrid','all');
  v:=public.course_builder(t,c,NULL,sc);
  PERFORM pg_temp.course097_assert('New draft has empty outline and content revision one',v->'modules'='[]'::jsonb AND v->>'revision'='1');
  PERFORM pg_temp.course097_expect('Other approved tutor cannot read owner draft',format('SELECT public.course_builder(%s,%L,NULL,%L)',other_t,c,sc),'P0404');
  PERFORM pg_temp.course097_expect('Student cannot read content builder',format('SELECT public.course_builder(%s,%L,NULL,%L)',student,c,sc),'42501');
  v:=public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m1,'title','  Intro  ','description','Overview'));
  PERFORM pg_temp.course097_assert('Owner creates module',v->>'revision'='2');
  PERFORM public.course_content_apply(t,c,2,'module_add',jsonb_build_object('moduleId',m2,'title','Practice','description',''));
  PERFORM public.course_content_apply(t,c,3,'module_edit',jsonb_build_object('moduleId',m1,'title','Fundamentals','description','Start here'));
  PERFORM public.course_content_apply(t,c,4,'module_move',jsonb_build_object('moduleId',m2,'direction','up'));
  v:=public.course_builder(t,c,NULL,sc);
  PERFORM pg_temp.course097_assert('Module editing and order persist',v->'modules'->0->>'moduleId'=m2::text AND v->'modules'->1->>'title'='Fundamentals' AND v->>'revision'='5');
  p:=jsonb_build_object('moduleId',m2,'direction','up');
  PERFORM pg_temp.course097_expect('Boundary module move rejected',format('SELECT public.course_content_apply(%s,%L,5,%L,%L)',t,c,'module_move',p),'P0409');
  PERFORM pg_temp.course097_expect('Stale revision rejected',format('SELECT public.course_content_apply(%s,%L,4,%L,%L)',t,c,'module_move',p),'P0409');
  PERFORM public.course_content_apply(other_t,c2,1,'module_add',jsonb_build_object('moduleId',mo,'title','Foreign module','description',''));
  PERFORM public.course_content_apply(other_t,c2,2,'lesson_add',jsonb_build_object('moduleId',mo,'lessonId',lo,'title','Foreign lesson','body','Private'));
  p:=jsonb_build_object('moduleId',mo,'lessonId',gen_random_uuid(),'title','Unauthorized','body','');
  PERFORM pg_temp.course097_expect('Cross-course module cannot receive lesson',format('SELECT public.course_content_apply(%s,%L,5,%L,%L)',t,c,'lesson_add',p),'P0404');
  PERFORM public.course_content_apply(t,c,5,'lesson_add',jsonb_build_object('moduleId',m1,'lessonId',l1,'title','First lesson','body','Written material'));
  PERFORM public.course_content_apply(t,c,6,'lesson_add',jsonb_build_object('moduleId',m1,'lessonId',l2,'title','Second lesson','body',''));
  PERFORM public.course_content_apply(t,c,7,'lesson_edit',jsonb_build_object('lessonId',l1,'title','Updated lesson','body','Private notes'));
  PERFORM public.course_content_apply(t,c,8,'lesson_move',jsonb_build_object('lessonId',l2,'direction','up'));
  v:=public.course_builder(t,c,l1,sc);
  PERFORM pg_temp.course097_assert('Lesson order and notes saved',v->'modules'->1->'lessons'->0->>'lessonId'=l2::text AND v->'lesson'->>'body'='Private notes' AND v->'lesson'->>'title'='Updated lesson');
  PERFORM pg_temp.course097_assert('Outline omits lesson notes',NOT (v->'modules'->1->'lessons'->1 ? 'body'));
  PERFORM pg_temp.course097_expect('Foreign lesson cannot be read',format('SELECT public.course_builder(%s,%L,%L,%L)',t,c,lo,sc),'P0404');
  p:=jsonb_build_object('lessonId',l1,'title','Stolen','body','');
  PERFORM pg_temp.course097_expect('Other tutor cannot edit owner lesson',format('SELECT public.course_content_apply(%s,%L,9,%L,%L)',other_t,c,'lesson_edit',p),'P0404');
  PERFORM pg_temp.course097_expect('Student cannot mutate lesson',format('SELECT public.course_content_apply(%s,%L,9,%L,%L)',student,c,'lesson_edit',p),'42501');
  p:=jsonb_build_object('lessonId',l1,'linkId',li,'title','Resource','url','http://example.invalid/');
  PERFORM pg_temp.course097_expect('Unsafe HTTP resource rejected',format('SELECT public.course_content_apply(%s,%L,9,%L,%L)',t,c,'link_add',p),'22023');
  PERFORM pg_temp.course097_expect('Unexpected action fields rejected',format('SELECT public.course_content_apply(%s,%L,9,%L,%L)',t,c,'link_add',p||'{"actorId":"2"}'::jsonb),'22023');
  PERFORM pg_temp.course097_expect('Publishing not a content action',format('SELECT public.course_content_apply(%s,%L,9,%L,%L)',t,c,'publish','{}'),'22023');
  PERFORM public.course_content_apply(t,c,9,'link_add',jsonb_build_object('lessonId',l1,'linkId',li,'title','Resource','url','https://example.invalid/'));
  v:=public.course_builder(t,c,l1,sc);
  PERFORM pg_temp.course097_assert('HTTPS link stored and returned',v->'lesson'->'links'->0->>'url'='https://example.invalid/' AND v->>'revision'='10');
  PERFORM pg_temp.course097_expect('Module with lessons cannot be deleted',format('SELECT public.course_content_apply(%s,%L,10,%L,%L)',t,c,'module_delete',jsonb_build_object('moduleId',m1)),'P0409');
  PERFORM pg_temp.course097_expect('Lesson with resources cannot be deleted',format('SELECT public.course_content_apply(%s,%L,10,%L,%L)',t,c,'lesson_delete',jsonb_build_object('lessonId',l1)),'P0409');

  -- These quotas are fresh after migration. Reset only within the rolled-back fixtures
  -- so rerunning the verification alone cannot consume a real tutor's quota.
  DELETE FROM public.course_media_limits WHERE tutor_id=t AND day=(now() AT TIME ZONE 'UTC')::date;
  v:=public.course_media_reserve(t,c,l1,video,'video','Recording',10000,sc);
  PERFORM pg_temp.course097_assert('Valid video reservation',v->>'mediaId'=video::text AND v->>'objectKey' IS NULL);
  PERFORM pg_temp.course097_expect('Second current video rejected',format('SELECT public.course_media_reserve(%s,%L,%L,%L,%L,%L,10000,%L)',t,c,l1,video2,'video','Duplicate',sc),'P0409');
  PERFORM pg_temp.course097_expect('Other tutor cannot reserve owner media',format('SELECT public.course_media_reserve(%s,%L,%L,%L,%L,%L,10000,%L)',other_t,c,l1,video2,'video','Foreign',sc),'P0404');
  PERFORM pg_temp.course097_expect('Cross-course lesson cannot receive media',format('SELECT public.course_media_reserve(%s,%L,%L,%L,%L,%L,10000,%L)',t,c,lo,video2,'video','Foreign',sc),'P0404');
  PERFORM pg_temp.course097_expect('Oversized PDF denied',format('SELECT public.course_media_reserve(%s,%L,%L,%L,%L,%L,3145729,%L)',t,c,l1,pdf,'pdf','Huge',sc),'22023');
  v:=public.course_media_attach(t,c,l1,video,sc,'upload-'||stamp);
  PERFORM pg_temp.course097_assert('Attached video awaits processing',v->>'state'='uploading' AND NOT (v ? 'uploadId'));
  PERFORM pg_temp.course097_expect('Pending video cannot be played',format('SELECT public.course_media_access(%s,%L,%L,%L,%L)',t,c,l1,video,sc),'P0404');
  UPDATE public.course_media SET next_check_at=clock_timestamp()-interval '1 second' WHERE media_id=video;
  PERFORM pg_temp.course097_assert('Worker scope isolates course media',public.course_media_claim(sc||'-other')->>'job' IS NULL);
  j:=public.course_media_claim(sc)->'job';token:=(j->>'lease')::uuid;
  PERFORM pg_temp.course097_assert('Worker claims due video using lease',j->>'mediaId'=video::text AND j->>'uploadId'='upload-'||stamp AND token IS NOT NULL);
  PERFORM pg_temp.course097_assert('Active media lease cannot be claimed twice',public.course_media_claim(sc)->>'job' IS NULL);
  PERFORM pg_temp.course097_assert('Wrong lease cannot finish',public.course_media_finish(sc,video,gen_random_uuid(),'ready','asset-'||stamp,'play-'||stamp,60)->>'updated'='false');
  PERFORM pg_temp.course097_assert('Wrong scope cannot finish',public.course_media_finish(sc||'-other',video,token,'ready','asset-'||stamp,'play-'||stamp,60)->>'updated'='false');
  PERFORM pg_temp.course097_expect('Video duration above limit denied',format('SELECT public.course_media_finish(%L,%L,%L,%L,%L,%L,7201)',sc,video,token,'ready','asset-'||stamp,'play-'||stamp),'22023');
  PERFORM pg_temp.course097_assert('Correct worker marks signed recording ready',public.course_media_finish(sc,video,token,'ready','asset-'||stamp,'play-'||stamp,60)->>'updated'='true');
  v:=public.course_builder(t,c,l1,sc);
  PERFORM pg_temp.course097_assert('Builder returns status and duration but no internal identifiers',v->'lesson'->'media'->0->>'state'='ready' AND v->'lesson'->'media'->0->>'durationSeconds' IS NOT NULL AND NOT (v->'lesson'->'media'->0 ?| ARRAY['uploadId','assetId','playbackId','objectKey','scope','lease']));
  PERFORM pg_temp.course097_assert('Owner can request private video access',public.course_media_access(t,c,l1,video,sc)->>'playbackId'='play-'||stamp);
  PERFORM pg_temp.course097_expect('Other tutor cannot request preview',format('SELECT public.course_media_access(%s,%L,%L,%L,%L)',other_t,c,l1,video,sc),'P0404');
  PERFORM pg_temp.course097_expect('Wrong scope cannot request preview',format('SELECT public.course_media_access(%s,%L,%L,%L,%L)',t,c,l1,video,sc||'-other'),'P0404');
  PERFORM pg_temp.course097_expect('Other tutor cannot remove media',format('SELECT public.course_media_remove(%s,%L,%L,%L,%L)',other_t,c,l1,video,sc),'P0404');
  PERFORM public.course_media_remove(t,c,l1,video,sc);
  PERFORM pg_temp.course097_expect('Removed video access stops immediately',format('SELECT public.course_media_access(%s,%L,%L,%L,%L)',t,c,l1,video,sc),'P0404');
  j:=public.course_media_claim(sc)->'job';
  PERFORM pg_temp.course097_assert('Provider deletion job retains asset reference',j->>'state'='cleanup' AND j->>'assetId'='asset-'||stamp);
  PERFORM public.course_media_finish(sc,video,(j->>'lease')::uuid,'cleaned',NULL,NULL,NULL);
  PERFORM pg_temp.course097_assert('Verified cleanup hides deleted media',public.course_builder(t,c,l1,sc)->'lesson'->'media'='[]'::jsonb);

  PERFORM public.course_media_reserve(t,c,l1,video2,'video','New recording',10000,sc);
  PERFORM public.course_media_attach(t,c,l1,video2,sc,'upload2-'||stamp);
  UPDATE public.course_media SET next_check_at=clock_timestamp()-interval '1 second' WHERE media_id=video2;
  j:=public.course_media_claim(sc)->'job';
  PERFORM public.course_media_remove(t,c,l1,video2,sc);
  PERFORM public.course_media_finish(sc,video2,(j->>'lease')::uuid,'ready','asset2-'||stamp,'play2-'||stamp,60);
  PERFORM pg_temp.course097_assert('Late worker cannot revive removed recording',(SELECT state FROM public.course_media WHERE media_id=video2)='cleanup');
  UPDATE public.course_media SET next_check_at=clock_timestamp()-interval '1 second' WHERE media_id=video2;
  j:=public.course_media_claim(sc)->'job';
  PERFORM public.course_media_finish(sc,video2,(j->>'lease')::uuid,'cleaned',NULL,NULL,NULL);

  v:=public.course_media_reserve(t,c,l1,pdf,'pdf','Handout',300,sc);
  PERFORM pg_temp.course097_assert('PDF path bound to exact course, lesson and media',v->>'objectKey'=c::text||'/'||l1::text||'/'||pdf::text||'.pdf');
  PERFORM pg_temp.course097_expect('PDF cannot attach Mux upload ID',format('SELECT public.course_media_attach(%s,%L,%L,%L,%L,%L)',t,c,l1,pdf,sc,'fake'),'P0409');
  v:=public.course_media_attach(t,c,l1,pdf,sc,NULL);
  PERFORM pg_temp.course097_assert('PDF becomes ready only after backend attachment',v->>'state'='ready' AND v->>'kind'='pdf');
  PERFORM pg_temp.course097_assert('PDF access returns storage path only to backend',public.course_media_access(t,c,l1,pdf,sc)->>'objectKey'=c::text||'/'||l1::text||'/'||pdf::text||'.pdf');
  PERFORM public.course_content_apply(t,c,10,'link_delete',jsonb_build_object('lessonId',l1,'linkId',li));
  PERFORM pg_temp.course097_expect('Lesson with attached file cannot be deleted',format('SELECT public.course_content_apply(%s,%L,11,%L,%L)',t,c,'lesson_delete',jsonb_build_object('lessonId',l1)),'P0409');
  PERFORM public.course_media_remove(t,c,l1,pdf,sc);
  j:=public.course_media_claim(sc)->'job';
  PERFORM public.course_media_finish(sc,pdf,(j->>'lease')::uuid,'cleaned',NULL,NULL,NULL);
  PERFORM public.course_media_reserve(t,c,l1,expired,'pdf','Expired attachment',100,sc);
  UPDATE public.course_media SET next_check_at=clock_timestamp()-interval '1 second',expires_at=clock_timestamp()-interval '1 second' WHERE media_id=expired;
  j:=public.course_media_claim(sc)->'job';
  PERFORM pg_temp.course097_assert('Abandoned upload selected for cleanup',j->>'mediaId'=expired::text AND j->>'state'='cleanup');
  PERFORM public.course_media_finish(sc,expired,(j->>'lease')::uuid,'retry',NULL,NULL,NULL);
  PERFORM pg_temp.course097_assert('Cleanup error preserves durable retry',(SELECT state='cleanup' AND lease_token IS NULL AND next_check_at>clock_timestamp() FROM public.course_media WHERE media_id=expired));
  UPDATE public.course_media SET next_check_at=clock_timestamp()-interval '1 second' WHERE media_id=expired;
  j:=public.course_media_claim(sc)->'job';
  PERFORM public.course_media_finish(sc,expired,(j->>'lease')::uuid,'cleaned',NULL,NULL,NULL);
  PERFORM pg_temp.course097_assert('Abandoned media finishes as failed',(SELECT state FROM public.course_media WHERE media_id=expired)='failed');
  PERFORM public.course_media_remove(t,c,l1,expired,sc);
  UPDATE public.course_media_limits SET used=10 WHERE tutor_id=t AND day=(now() AT TIME ZONE 'UTC')::date AND kind='video';
  PERFORM pg_temp.course097_expect('Persistent daily video quota enforced',format('SELECT public.course_media_reserve(%s,%L,%L,%L,%L,%L,10000,%L)',t,c,l1,gen_random_uuid(),'video','Quota',sc),'P0429');

  PERFORM public.course_content_apply(t,c,11,'lesson_delete',jsonb_build_object('lessonId',l1));
  PERFORM pg_temp.course097_assert('Lesson can be deleted after all resources removed',NOT EXISTS(SELECT 1 FROM public.course_lessons WHERE lesson_id=l1));
  PERFORM public.course_content_apply(t,c,12,'lesson_delete',jsonb_build_object('lessonId',l2));
  PERFORM public.course_content_apply(t,c,13,'module_delete',jsonb_build_object('moduleId',m1));
  v:=public.course_builder(t,c,NULL,sc);
  PERFORM pg_temp.course097_assert('Empty module can be deleted without damaging siblings',jsonb_array_length(v->'modules')=1 AND v->'modules'->0->>'moduleId'=m2::text AND v->'modules'->0->>'position'='1');
  PERFORM public.course_set_draft_status(t,c,1,'archived');
  PERFORM pg_temp.course097_expect('Archived content builder denied',format('SELECT public.course_builder(%s,%L,NULL,%L)',t,c,sc),'P0409');
  PERFORM public.course_set_draft_status(t,c,2,'draft');
  PERFORM pg_temp.course097_assert('Restored draft retains modules',public.course_builder(t,c,NULL,sc)->'modules'->0->>'moduleId'=m2::text);
  FOREACH tab IN ARRAY ARRAY['public.course_modules','public.course_lessons','public.course_lesson_links','public.course_media','public.course_media_limits'] LOOP
    PERFORM pg_temp.course097_assert('RLS enabled: '||tab,(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
      PERFORM pg_temp.course097_assert('Direct table/column access denied: '||tab||' / '||r,
        NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE,REFERENCES'));
    END LOOP;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    FOREACH fn IN ARRAY ARRAY['public.course_builder(bigint,uuid,uuid,text)','public.course_content_apply(bigint,uuid,integer,text,jsonb)',
      'public.course_media_reserve(bigint,uuid,uuid,uuid,text,text,bigint,text)','public.course_media_attach(bigint,uuid,uuid,uuid,text,text)',
      'public.course_media_remove(bigint,uuid,uuid,uuid,text)','public.course_media_access(bigint,uuid,uuid,uuid,text)',
      'public.course_media_claim(text)','public.course_media_finish(text,uuid,uuid,text,text,text,numeric)'] LOOP
      PERFORM pg_temp.course097_assert('RPC grant: '||fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.course_lock_draft(bigint,uuid)','public.course_assert_lesson(uuid,uuid)','public.course_media_record(public.course_media)','public.course_content_fields(jsonb,text[])'] LOOP
      PERFORM pg_temp.course097_assert('Private helper restricted: '||fn||' / '||r,NOT has_function_privilege(r,fn,'EXECUTE'));
    END LOOP;
  END LOOP;
  PERFORM pg_temp.course097_assert('Course storage restrictive policy installed',EXISTS(SELECT 1 FROM pg_policies
    WHERE schemaname='storage' AND tablename='objects' AND policyname='course_materials_backend_only' AND permissive='RESTRICTIVE'
      AND 'anon'=ANY(roles) AND 'authenticated'=ANY(roles) AND cmd='ALL'));
  PERFORM pg_temp.course097_assert('Storage object RLS enabled',(SELECT relrowsecurity FROM pg_class WHERE oid='storage.objects'::regclass));
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed
FROM pg_temp.course_097_results ORDER BY n;
ROLLBACK;

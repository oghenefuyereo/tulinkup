-- Rollback-only staging fixture; no real uploads or provider calls.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok131(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Phase 131 failed: %',label; END IF; END;
$$;
CREATE FUNCTION pg_temp.deny131(stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
 BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 PERFORM pg_temp.ok131(actual=expected,stmt||' expected '||expected||', got '||actual);
END;
$$;
DO $$
DECLARE
 t bigint; learner bigint:=993000000000+floor(random()*10000000)::bigint; peer bigint:=learner+1; outsider bigint:=learner+2;
 c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
 video uuid:=gen_random_uuid(); private_video uuid:=gen_random_uuid(); sc text:='https://fixture-'||c::text||'.invalid';
 v jsonb; role_name text; tab text;
BEGIN
 SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 1;
 IF t IS NULL THEN RAISE EXCEPTION 'An approved staging tutor is required'; END IF;
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (learner,'Phase13 learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
 (peer,'Phase13 peer',c::text||'-peer@example.invalid','fixture','student','active',now()),
 (outsider,'Phase13 outsider',c::text||'-outsider@example.invalid','fixture','student','active',now());
 PERFORM public.course_save_draft(t,c,0,'Phase13 course','Private fixture','Design','self_paced','beginner');
 PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Module','description',''));
 PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Lesson','body','Preview notes'));
 PERFORM public.course_content_apply(t,c,3,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Private lesson','body','Private notes'));
 INSERT INTO public.course_media(media_id,lesson_id,scope,kind,title,size_bytes,state,upload_id,asset_id,playback_id,duration_seconds,expires_at,next_check_at) VALUES
 (video,l,sc,'video','Promotional fixture',100,'ready',gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text,100,now(),now()),
 (private_video,l2,sc,'video','Private fixture',100,'ready',gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text,100,now(),now());
 PERFORM public.course_marketplace(t,c,sc,'thumbnail','{"thumbnail":"YWJj"}');
 PERFORM public.course_marketplace(t,c,sc,'preview_set',jsonb_build_object('lessonId',l,'mediaId',video));
 PERFORM public.course_marketplace(t,c,sc,'promo_set',jsonb_build_object('mediaId',video));
 PERFORM pg_temp.ok131(public.course_marketplace(t,c,sc,'settings','{}')->>'promoMediaId'=video::text,'draft promo saved');
 PERFORM public.course_publication(t,c,1,4,true,sc);
 PERFORM public.course_enrol(learner,c,sc);
 PERFORM public.course_enrol(peer,c,sc);
 PERFORM pg_temp.deny131(format('SELECT public.course_marketplace(%s,%L,%L,%L,%L)',t,c,sc,'thumbnail','{"thumbnail":null}'),'P0409');
 v:=public.course_marketplace(outsider,c,sc,'preview','{}');
 PERFORM pg_temp.ok131(v->>'body'='Preview notes' AND v->>'mediaId'=video::text AND NOT (v?'activities'),'explicit preview only');
 PERFORM pg_temp.ok131(public.course_marketplace(outsider,c,sc,'video',jsonb_build_object('mediaId',video))->>'kind'='video','authorized video metadata');
 PERFORM pg_temp.deny131(format('SELECT public.course_marketplace(%s,%L,%L,%L,%L)',outsider,c,sc,'video',jsonb_build_object('mediaId',private_video)),'P0404');
 PERFORM pg_temp.deny131(format('SELECT public.course_marketplace(%s,%L,%L,%L,%L)',outsider,c,sc||'x','preview','{}'),'P0404');
 PERFORM pg_temp.deny131(format('SELECT public.course_marketplace(%s,%L,%L,%L,%L)',outsider,c,sc,'review','{"rating":5,"body":"Fake"}'),'42501');
 PERFORM pg_temp.deny131(format('SELECT public.course_marketplace(%s,%L,%L,%L,%L)',t,c,sc,'review','{"rating":5,"body":"Self"}'),'42501');
 PERFORM public.course_marketplace(learner,c,sc,'review','{"rating":4,"body":"Good"}');
 PERFORM public.course_marketplace(learner,c,sc,'review','{"rating":5,"body":"Updated"}');
 PERFORM public.course_marketplace(peer,c,sc,'review','{"rating":3,"body":"Helpful"}');
 v:=public.course_marketplace(outsider,c,sc,'reviews','{"offset":0}');
 PERFORM pg_temp.ok131((v->>'rating')::numeric=4 AND (v->>'reviewCount')::int=2 AND jsonb_array_length(v->'reviews')=2,'unique reviews');
 INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(outsider,peer);
 v:=public.course_marketplace(outsider,c,sc,'reviews','{"offset":0}');
 PERFORM pg_temp.ok131((v->>'rating')::numeric=5 AND (v->>'reviewCount')::int=1,'blocked review excluded');
 DELETE FROM public.user_blocks WHERE blocker_id=outsider AND blocked_id=peer;
 PERFORM public.course_marketplace(learner,c,sc,'review_remove','{}');
 PERFORM pg_temp.ok131(public.course_marketplace(outsider,c,sc,'reviews','{"offset":0}')->>'reviewCount'='1','remove review');
 PERFORM public.course_marketplace(outsider,c,sc,'wishlist','{"saved":true}');
 PERFORM public.course_marketplace(outsider,c,sc,'wishlist','{"saved":true}');
 v:=public.course_catalog(outsider,sc,'wishlist','','',0);
 PERFORM pg_temp.ok131(jsonb_array_length(v->'courses')=1 AND v#>>'{courses,0,thumbnail}'='YWJj','wishlist and thumbnail card');
 PERFORM public.course_marketplace(outsider,c,sc,'wishlist','{"saved":false}');
 PERFORM pg_temp.ok131(jsonb_array_length(public.course_catalog(outsider,sc,'wishlist','','',0)->'courses')=0,'wishlist removed');
 PERFORM public.course_save_draft(t,c2,0,'Phase13 related','Private fixture','Design','self_paced','beginner');
 PERFORM public.course_content_apply(t,c2,1,'module_add',jsonb_build_object('moduleId',m2,'title','Module','description',''));
 l2:=gen_random_uuid();
 PERFORM public.course_content_apply(t,c2,2,'lesson_add',jsonb_build_object('moduleId',m2,'lessonId',l2,'title','Lesson','body','Notes'));
 PERFORM public.course_publication(t,c2,1,3,true,sc);
 PERFORM pg_temp.ok131(public.course_marketplace(outsider,c,sc,'related','{}')#>>'{courses,0,courseId}'=c2::text,'related course');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH tab IN ARRAY ARRAY['course_marketplace_settings','course_reviews','course_wishlists'] LOOP
   PERFORM pg_temp.ok131(NOT has_table_privilege(role_name,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE'),'private table / '||role_name);
  END LOOP;
  PERFORM pg_temp.ok131(has_function_privilege(role_name,'public.course_marketplace(bigint,uuid,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'private RPC / '||role_name);
 END LOOP;
END;
$$;
SELECT 'Phase 131 assertions passed' AS result;
ROLLBACK;

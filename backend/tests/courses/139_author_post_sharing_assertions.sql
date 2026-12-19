-- Run in Supabase SQL editor after applying migration 139. All fixtures roll back.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok139(v boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'Author post sharing 139 failed: %',label; END IF; END $$;
DO $$
DECLARE sc text:='https://sharing-'||gen_random_uuid()||'.invalid'; a bigint:=995000000000+floor(random()*10000000)::bigint;
 b bigint:=a+1; job uuid:=gen_random_uuid(); employer uuid:=gen_random_uuid(); post bigint; video_post bigint; video_id uuid:=gen_random_uuid(); rid uuid; tutor bigint; course uuid:=gen_random_uuid(); cert uuid:=gen_random_uuid(); v jsonb; role_name text; tab text;
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
  (a,'Sharing owner',a||'@example.invalid','fixture','student','active',now()),(b,'Sharing reader',b||'@example.invalid','fixture','student','active',now());
 INSERT INTO public.student_community_preferences(user_id,discoverable,private_account) VALUES(a,true,false),(b,true,false)
  ON CONFLICT(user_id) DO UPDATE SET discoverable=true,private_account=false;
 INSERT INTO public.community_posts(author_id,content,visibility) VALUES(a,'Fixture community post','community') RETURNING id INTO post;
 PERFORM pg_temp.ok139(public.content_share_target(sc,NULL,'post',post::text) IS NULL,'anonymous community content denied');
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'post',post::text)->>'canRepost'='true','public community post');
 v:=public.content_sharing(sc,a,'target','post',post::text,'{}');
 PERFORM pg_temp.ok139(v#>>'{target,canShare}'='true' AND v#>>'{target,canRepost}'='false','author can share but cannot repost');
 PERFORM public.content_sharing(sc,a,'intent','post',post::text,'{"channel":"copy"}');
 PERFORM public.content_sharing(sc,a,'intent','post',post::text,'{"channel":"message"}');
 BEGIN
  PERFORM public.content_sharing(sc,a,'repost','post',post::text,'{"thoughts":""}');
  RAISE EXCEPTION 'Self-repost unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.content_sharing(sc,a,'repost','post',post::text,'{"thoughts":"My thoughts"}');
  RAISE EXCEPTION 'Self-repost with thoughts unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Legacy self-reposts remain stored, but must not appear or count.
 INSERT INTO public.content_reposts(scope,actor_id,kind,target_id,thoughts) VALUES(sc,a,'post',post::text,'Legacy');
 v:=public.content_sharing(sc,a,'target','post',post::text,'{}');
 PERFORM pg_temp.ok139(v->>'own' IS NULL AND v->>'count'='0','legacy self-repost excluded from counts and state');
 PERFORM pg_temp.ok139(public.content_sharing(sc,b,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'legacy self-repost not visible');
 v:=public.content_sharing(sc,a,'status',NULL,NULL,jsonb_build_object('targets',jsonb_build_array(jsonb_build_object('kind','post','id',post::text))));
 PERFORM pg_temp.ok139(v#>>'{statuses,0,canShare}'='true' AND v#>>'{statuses,0,canRepost}'='false' AND v#>>'{statuses,0,own}' IS NULL,'owner batch permissions');
 PERFORM public.content_sharing(sc,a,'undo','post',post::text,'{}');
 v:=public.content_sharing(sc,b,'repost','post',post::text,'{"thoughts":"Useful"}');rid:=(v->>'own')::uuid;
 PERFORM pg_temp.ok139(public.content_sharing(sc,b,'repost','post',post::text,'{"thoughts":"Duplicate"}')->>'own'=rid::text,'idempotent repost');
 v:=public.content_sharing(sc,b,'feed',NULL,NULL,'{"offset":0}');
 PERFORM pg_temp.ok139(v#>>'{items,0,viewerRepostId}'=rid::text AND v#>>'{items,0,own}'='true','viewer active repost in feed');
 v:=public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}');
 PERFORM pg_temp.ok139(v#>>'{items,0,viewerRepostId}' IS NULL AND v#>>'{items,0,own}'='false','original author sees other user repost without active state');
 v:=public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}');
 PERFORM pg_temp.ok139(jsonb_array_length(v->'items')=1 AND v#>>'{items,0,thoughts}'='Useful','reference feed and no duplicate');
 PERFORM pg_temp.ok139(v#>>'{items,0,target,content}'='Fixture community post' AND v#>>'{items,0,target,authorId}'=a::text AND v#>>'{items,0,target,createdAt}' IS NOT NULL,'feed retains original post renderer data');
 v:=public.content_sharing(sc,b,'status',NULL,NULL,jsonb_build_object('targets',jsonb_build_array(jsonb_build_object('kind','post','id',post::text))));
 PERFORM pg_temp.ok139(v#>>'{statuses,0,own}'=rid::text AND v#>>'{statuses,0,count}'='1','batch returns active repost and count');
 PERFORM pg_temp.ok139(public.content_sharing(sc||'x',a,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'scope isolation');
 PERFORM public.content_sharing(sc,a,'report',NULL,NULL,jsonb_build_object('repostId',rid,'reason','Fixture report'));
 PERFORM public.content_sharing(sc,a,'report',NULL,NULL,jsonb_build_object('repostId',rid,'reason','Duplicate'));
 PERFORM pg_temp.ok139((SELECT count(*) FROM public.content_repost_reports WHERE repost_id=rid)=1,'report deduplication');
 UPDATE public.community_posts SET visibility='followers' WHERE id=post;
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'post',post::text) IS NULL,'followers-only denial');
 PERFORM pg_temp.ok139(public.content_share_target(sc,a,'post',post::text) IS NULL,'owner followers-only sharing denied');
 PERFORM pg_temp.ok139(public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'repost immediately disappears');
 PERFORM pg_temp.ok139(public.content_sharing(sc,b,'status',NULL,NULL,jsonb_build_object('targets',jsonb_build_array(jsonb_build_object('kind','post','id',post::text))))->'statuses'='[]'::jsonb,'private original omitted from batch');
 UPDATE public.community_posts SET visibility='only_me' WHERE id=post;
 PERFORM pg_temp.ok139(public.content_share_target(sc,a,'post',post::text) IS NULL,'owner only-me sharing denied');
 UPDATE public.community_posts SET visibility='community' WHERE id=post;
 UPDATE public.student_community_preferences SET private_account=true WHERE user_id=a;
 PERFORM pg_temp.ok139(public.content_share_target(sc,a,'post',post::text) IS NULL,'private author cannot bypass privacy');
 UPDATE public.student_community_preferences SET private_account=false WHERE user_id=a;
 UPDATE public.content_reposts SET hidden=true WHERE id=rid;
 PERFORM pg_temp.ok139(public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'moderation hides repost');
 UPDATE public.content_reposts SET hidden=false WHERE id=rid;
 PERFORM public.content_sharing(sc,b,'undo','post',post::text,'{}');
 PERFORM pg_temp.ok139(NOT EXISTS(SELECT FROM public.content_reposts WHERE id=rid),'undo');
 v:=public.content_sharing(sc,b,'status',NULL,NULL,jsonb_build_object('targets',jsonb_build_array(jsonb_build_object('kind','post','id',post::text))));
 PERFORM pg_temp.ok139(v#>>'{statuses,0,own}' IS NULL AND v#>>'{statuses,0,count}'='0','undo clears action state');
 -- A ready video uses fixture provider IDs only; never contacts Mux.
 INSERT INTO public.community_posts(author_id,content,visibility,post_type) VALUES(a,'Fixture video caption','community','video') RETURNING id INTO video_post;
 INSERT INTO public.community_post_videos(id,author_id,post_id,status,original_size_bytes,duration_seconds,width,height,provider_asset_id,provider_playback_id,ready_at)
 VALUES(video_id,a,video_post,'ready',100,18,1280,720,'fixture-asset-'||video_id,'fixture-playback-'||video_id,now());
 PERFORM public.content_sharing(sc,b,'repost','post',video_post::text,'{"thoughts":""}');
 v:=public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}');
 PERFORM pg_temp.ok139(v#>>'{items,0,target,id}'=video_post::text AND v#>>'{items,0,target,video,videoId}'=video_id::text AND (v#>>'{items,0,target,video,durationSeconds}')::numeric=18,'original video reference and duration');
 PERFORM pg_temp.ok139(NOT ((v#>'{items,0,target,video}') ? 'providerPlaybackId'),'no provider playback secrets in feed');
 PERFORM public.content_sharing(sc,b,'undo','post',video_post::text,'{}');
 INSERT INTO public.hiring_employers(id,scope,email,state,profile,web_visible) VALUES(employer,sc,employer||'@example.invalid','approved','{"name":"Fixture employer"}',true);
 INSERT INTO public.hiring_jobs(id,scope,company,org,info,deadline,web_visible) VALUES(job,sc,employer,'Fixture employer','{"title":"Fixture internship","type":"Internship","description":"Fixture"}',now()+interval '1 day',true);
 PERFORM pg_temp.ok139(public.content_share_target(sc,NULL,'job',job::text)->>'canShare'='true','public job link');
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'job',job::text)#>>'{company,name}'='Fixture employer' AND public.content_share_target(sc,b,'job',job::text)->>'jobType'='Internship','job preview metadata');
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'company',employer::text)->>'canRepost'='false','company external only');
 PERFORM pg_temp.ok139(public.content_share_target(sc||'x',b,'job',job::text) IS NULL,'job scope');
 PERFORM public.content_sharing(sc,b,'repost','job',job::text,'{"thoughts":""}');
 PERFORM public.content_sharing(sc,b,'intent','job',job::text,'{"channel":"copy"}');
 PERFORM pg_temp.ok139((SELECT total FROM public.content_share_intents WHERE scope=sc AND target_id=job::text)=1,'intent recorded');
 UPDATE public.hiring_jobs SET deadline=now()-interval '1 second' WHERE id=job;
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'job',job::text) IS NULL,'expired job denied');
 PERFORM pg_temp.ok139(public.content_sharing(sc,a,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'expired repost hidden');
 INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(a,b);
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'post',post::text) IS NULL,'blocked original denied');
 DELETE FROM public.user_blocks WHERE blocker_id=a AND blocked_id=b;
 SELECT u.id INTO tutor FROM public.users u WHERE public.course_can_manage(u.id) ORDER BY u.id LIMIT 1;
 IF tutor IS NULL THEN RAISE NOTICE 'No approved tutor: course/certificate checks skipped';
 ELSE
  PERFORM public.course_save_draft(tutor,course,0,'Fixture course','Sharing test','Design','self_paced','beginner');
  PERFORM pg_temp.ok139(public.content_share_target(sc,b,'course',course::text) IS NULL,'draft denied');
  UPDATE public.learning_courses SET status='published',publication_scope=sc,published_at=now() WHERE course_id=course;
  PERFORM pg_temp.ok139(public.content_share_target(sc,b,'course',course::text)->>'canRepost'='true','published course share');
  PERFORM pg_temp.ok139(public.content_share_target(sc,b,'preview',course::text) IS NULL,'unconfigured preview denied');
  INSERT INTO public.course_certificates(certificate_id,course_id,learner_id,scope,learner_name,course_title,shared)
   VALUES(cert,course,a,sc,'Fixture owner','Fixture course',true);
  PERFORM pg_temp.ok139(public.content_share_target(sc,a,'certificate',cert::text)->>'canRepost'='true','owner can share certificate');
  PERFORM pg_temp.ok139(public.content_share_target(sc,b,'certificate',cert::text)->>'canShare'='false','not certificate owner');
  PERFORM public.content_sharing(sc,a,'repost','certificate',cert::text,'{"thoughts":"Completed"}');
  PERFORM pg_temp.ok139(jsonb_array_length(public.content_sharing(sc,b,'feed',NULL,NULL,'{"offset":0}')->'items')=1,'public certificate repost');
  UPDATE public.course_certificates SET shared=false WHERE certificate_id=cert;
  PERFORM pg_temp.ok139(public.content_sharing(sc,b,'feed',NULL,NULL,'{"offset":0}')->'items'='[]'::jsonb,'certificate revocation hides repost');
  UPDATE public.learning_courses SET status='draft',publication_scope=NULL,published_at=NULL WHERE course_id=course;
  PERFORM pg_temp.ok139(public.content_share_target(sc,b,'course',course::text) IS NULL,'unpublished course denied');
 END IF;
 PERFORM pg_temp.ok139(public.content_share_target(sc,b,'announcement',job::text) IS NULL,'excluded type');
 BEGIN
  PERFORM public.content_repost_admin(sc,b,0,'invalid','list','{"offset":0,"hidden":false}');
  RAISE EXCEPTION 'Unauthorized moderator accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  FOREACH tab IN ARRAY ARRAY['content_reposts','content_repost_reports','content_share_intents','content_repost_moderation'] LOOP
   PERFORM pg_temp.ok139(NOT has_table_privilege(role_name,'public.'||tab,'SELECT,INSERT,UPDATE,DELETE'),'private table '||tab);
  END LOOP;
  PERFORM pg_temp.ok139(has_function_privilege(role_name,'public.content_sharing(text,bigint,text,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'RPC grant');
  PERFORM pg_temp.ok139(has_function_privilege(role_name,'public.content_repost_admin(text,bigint,integer,text,text,jsonb)','EXECUTE')=(role_name='tulinkup_backend'),'admin RPC grant');
 END LOOP;
END $$;
ROLLBACK;
SELECT 'Author post sharing 139 assertions passed' AS result;

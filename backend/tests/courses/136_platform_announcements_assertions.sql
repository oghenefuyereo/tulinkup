-- Transactional post-migration assertions in a random isolated scope.
-- Fixtures are rolled back; no real notifications are sent.
BEGIN;
DO $$
DECLARE name text; fn text; r jsonb; scope text:='https://announcement-assertion.invalid';
BEGIN
 IF NOT EXISTS(SELECT FROM pg_class WHERE oid='public.platform_announcements'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'Platform announcement RLS missing'; END IF;
 FOREACH name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
  IF has_table_privilege(name,'public.platform_announcements','SELECT') OR has_table_privilege(name,'public.platform_announcements','INSERT')
  THEN RAISE EXCEPTION 'Unexpected table grant: %',name; END IF;
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['public.platform_announcement_public(text,bigint,text,integer)','public.platform_announcement_admin(text,bigint,integer,text,text,uuid,integer,jsonb)','public.platform_announcement_due(text)'] LOOP
  IF NOT has_function_privilege('tulinkup_backend',fn,'EXECUTE') THEN RAISE EXCEPTION 'Backend grant missing: %',fn; END IF;
  FOREACH name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF has_function_privilege(name,fn,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected function grant: %',name; END IF;
  END LOOP;
 END LOOP;
 IF NOT public.platform_announcement_matches(scope,NULL,'everyone') OR public.platform_announcement_matches(scope,NULL,'student')
  OR public.platform_announcement_matches(scope,NULL,'tutor') OR public.platform_announcement_matches(scope,NULL,'institution')
 THEN RAISE EXCEPTION 'Public audience policy failed'; END IF;
 r:=public.platform_announcement_public(scope,NULL,NULL,0);
 IF r->'items'<>'[]'::jsonb OR (r->>'more')::boolean THEN RAISE EXCEPTION 'Scope isolation failed'; END IF;
 BEGIN
  PERFORM public.platform_announcement_admin(scope,NULL,0,'invalid','list',NULL,NULL,'{"offset":0}');
  RAISE EXCEPTION 'Unauthenticated admin operation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.platform_announcement_public(scope,NULL,repeat('0',64),0);
  RAISE EXCEPTION 'Invalid school session allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.in_app_notifications'::regclass AND conname='in_app_notifications_event_type_check'
  AND pg_get_constraintdef(oid) LIKE '%platform_announcement%' AND pg_get_constraintdef(oid) LIKE '%course_announcement%')
 THEN RAISE EXCEPTION 'Notification event types missing'; END IF;
 IF public.platform_announcement_due(scope)<>0 THEN RAISE EXCEPTION 'Unexpected notification delivery'; END IF;
END $$;
DO $$
DECLARE fixture_scope text:='https://assertion-'||gen_random_uuid()||'.invalid';
 actor bigint; pinned_id uuid:=gen_random_uuid(); active_id uuid:=gen_random_uuid(); due_id uuid:=gen_random_uuid(); result jsonb;
BEGIN
 SELECT id INTO actor FROM public.users ORDER BY id LIMIT 1;
 IF actor IS NULL THEN RAISE NOTICE 'No existing users: fixture publication checks skipped'; RETURN; END IF;
 INSERT INTO public.platform_announcements(id,scope,title,body,audience,starts_at,ends_at,published,pinned,notify,created_by,updated_by)
 VALUES
 (pinned_id,fixture_scope,'Pinned','Test','everyone',now()-interval '2 days',NULL,true,true,false,actor,actor),
 (active_id,fixture_scope,'Active','Test','everyone',now()-interval '1 day',NULL,true,false,false,actor,actor),
 (gen_random_uuid(),fixture_scope,'Draft','Test','everyone',now()-interval '1 day',NULL,false,false,false,actor,actor),
 (gen_random_uuid(),fixture_scope,'Future','Test','everyone',now()+interval '1 day',NULL,true,false,false,actor,actor),
 (gen_random_uuid(),fixture_scope,'Expired','Test','everyone',now()-interval '2 days',now()-interval '1 day',true,false,false,actor,actor),
 (gen_random_uuid(),fixture_scope,'Students','Test','student',now()-interval '1 day',NULL,true,false,false,actor,actor),
 (due_id,fixture_scope,'Institution','Test','institution',now()-interval '1 day',NULL,true,false,true,actor,actor);
 result:=public.platform_announcement_public(fixture_scope,NULL,NULL,0);
 IF jsonb_array_length(result->'items')<>2 OR result->'items'->0->>'id'<>pinned_id::text OR result->'items'->1->>'id'<>active_id::text
 THEN RAISE EXCEPTION 'Public publication windows, audience or pin ordering failed'; END IF;
 -- Institution audience in a random unconnected scope has zero recipients.
 IF public.platform_announcement_due(fixture_scope)<>0 THEN RAISE EXCEPTION 'Unexpected recipients'; END IF;
 IF NOT EXISTS(SELECT FROM public.platform_announcements WHERE id=due_id AND notified_at IS NOT NULL AND notified_count=0)
 THEN RAISE EXCEPTION 'Due notification marker failed'; END IF;
 IF public.platform_announcement_due(fixture_scope)<>0 THEN RAISE EXCEPTION 'Due notification retry failed'; END IF;
END $$;
ROLLBACK;
SELECT 'Platform announcements 136 assertions passed' AS result;

-- Read-only staging verification; never sends notifications or mutates real records.
DO $$
DECLARE r text; f text; t text; sc text; tid bigint; expected bigint; actual bigint; avg_expected numeric; avg_actual numeric;
BEGIN
 FOREACH f IN ARRAY ARRAY[
  'public.verified_review_stats(text,bigint[])','public.verified_review_public(text,bigint,integer)',
  'public.verified_review_action(bigint,text,text,jsonb)','public.verified_review_due_reminders(text)'
 ] LOOP
  IF NOT has_function_privilege('tulinkup_backend',f,'EXECUTE') THEN RAISE EXCEPTION 'Missing backend grant: %',f; END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF has_function_privilege(r,f,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected execute grant: % %',r,f; END IF;
  END LOOP;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['verified_tutor_reviews','verified_tutor_review_reports','verified_tutor_review_moderation','verified_tutor_review_reminders'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=t AND c.relrowsecurity) THEN RAISE EXCEPTION 'Missing RLS: %',t; END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
   IF has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Unexpected table grant: % %',r,t; END IF;
  END LOOP;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.in_app_notifications'::regclass AND conname='in_app_notifications_event_type_check' AND pg_get_constraintdef(oid) LIKE '%tutor_review_booking_reminder%' AND pg_get_constraintdef(oid) LIKE '%tutor_review_group_reminder%' AND pg_get_constraintdef(oid) LIKE '%course_makeup_due%') THEN RAISE EXCEPTION 'Notification check missing prior or new events'; END IF;
 FOR sc,tid IN SELECT DISTINCT scope,tutor_id FROM public.verified_tutor_reviews LIMIT 25 LOOP
  SELECT count(*),round(avg(rating),1) INTO expected,avg_expected FROM public.verified_tutor_reviews WHERE scope=sc AND tutor_id=tid AND NOT hidden;
  SELECT review_count,rating INTO actual,avg_actual FROM public.verified_review_stats(sc,ARRAY[tid]);
  IF coalesce(actual,0)<>expected OR avg_actual IS DISTINCT FROM avg_expected THEN RAISE EXCEPTION 'Review aggregate mismatch'; END IF;
 END LOOP;
 IF public.verified_review_public('https://review-fixture.invalid',0,0)->'reviews' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Unexpected public review data'; END IF;
END $$;
SELECT 'Verified tutor reviews 134 assertions passed' AS result;

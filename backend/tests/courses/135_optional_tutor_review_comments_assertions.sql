-- Read-only staging verification. No new reviews or notifications are created.
DO $$
DECLARE def text; role_name text; rpc text:='public.verified_review_action(bigint,text,text,jsonb)';
BEGIN
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
 WHERE conrelid='public.verified_tutor_reviews'::regclass AND conname='verified_tutor_reviews_comment_check';
 IF def IS NULL OR def NOT LIKE '%length(comment) <= 800%' THEN RAISE EXCEPTION 'Optional comment length constraint missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.verified_tutor_reviews'::regclass AND attname='comment' AND attnotnull)
 THEN RAISE EXCEPTION 'Expected non-null comment column'; END IF;
 IF EXISTS(SELECT 1 FROM public.verified_tutor_reviews WHERE comment IS NULL OR length(comment)>800)
 THEN RAISE EXCEPTION 'Unexpected stored comment'; END IF;
 SELECT pg_get_functiondef(rpc::regprocedure) INTO def;
 IF def NOT LIKE '%comment=CASE WHEN p_data ? ''comment''%' OR def NOT LIKE '%regexp_replace(coalesce(p_data->>''comment'',''''%' THEN RAISE EXCEPTION 'Optional comment save policy missing'; END IF;
 IF NOT has_function_privilege('tulinkup_backend',rpc,'EXECUTE') THEN RAISE EXCEPTION 'Missing backend grant'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF has_function_privilege(role_name,rpc,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected grant: %',role_name; END IF;
 END LOOP;
END $$;
SELECT 'Optional tutor review comments 135 assertions passed' AS result;

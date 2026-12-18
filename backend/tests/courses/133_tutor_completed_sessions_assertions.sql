-- Safe read-only verification on the installed database.
DO $$
DECLARE r text; t bigint; sc text; expected bigint;
BEGIN
  IF NOT has_function_privilege('tulinkup_backend','public.tutor_completed_session_count(bigint,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Backend execute grant missing';
  END IF;
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_function_privilege(r,'public.tutor_completed_session_count(bigint,text)','EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected grant: %', r;
    END IF;
  END LOOP;
  SELECT user_id INTO t FROM public.tutor_profiles ORDER BY user_id LIMIT 1;
  IF t IS NOT NULL THEN
    FOR sc IN SELECT DISTINCT scope FROM public.course_live_sessions s
      JOIN public.learning_courses c USING(course_id) WHERE c.tutor_id=t
      UNION SELECT 'https://count-verification.invalid'
    LOOP
      SELECT (SELECT count(*) FROM public.bookings WHERE tutor_id=t AND status='completed')+
        (SELECT count(*) FROM public.group_classes WHERE tutor_id=t AND status='completed')+
        (SELECT count(DISTINCT s.meeting_id) FROM public.course_live_sessions s
          JOIN public.learning_courses c USING(course_id)
          JOIN public.meeting_meetings m USING(meeting_id)
          WHERE c.tutor_id=t AND m.host_id=t AND m.status='completed' AND s.scope=sc)
        INTO expected;
      IF public.tutor_completed_session_count(t,sc) IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'Completed session total mismatch';
      END IF;
    END LOOP;
  END IF;
END $$;
SELECT 'Session count 133 assertions passed' AS result;

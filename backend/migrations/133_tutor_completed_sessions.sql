BEGIN;
SET LOCAL lock_timeout='5s';

-- Read only authoritative completion states. Legacy classrooms have no
-- deployment scope; course classes are scoped exactly like the Courses API.
CREATE FUNCTION public.tutor_completed_session_count(p_tutor bigint,p_scope text)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
  SELECT
    (SELECT count(*) FROM public.bookings b
      WHERE b.tutor_id=p_tutor AND b.status='completed')
    +
    (SELECT count(*) FROM public.group_classes g
      WHERE g.tutor_id=p_tutor AND g.status='completed')
    +
    (SELECT count(DISTINCT s.meeting_id)
      FROM public.learning_courses c
      JOIN public.course_live_sessions s ON s.course_id=c.course_id
      JOIN public.meeting_meetings m ON m.meeting_id=s.meeting_id
      WHERE c.tutor_id=p_tutor AND m.host_id=p_tutor
        AND s.scope=p_scope AND m.status='completed');
$$;

REVOKE ALL ON FUNCTION public.tutor_completed_session_count(bigint,text)
  FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.tutor_completed_session_count(bigint,text)
  TO tulinkup_backend;
COMMIT;

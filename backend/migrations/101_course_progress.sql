BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.course_lesson_progress(
 course_id uuid NOT NULL, learner_id bigint NOT NULL, scope text NOT NULL,
 lesson_id uuid NOT NULL REFERENCES public.course_lessons(lesson_id) ON DELETE CASCADE,
 activities uuid[] NOT NULL, completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(course_id,learner_id,scope,lesson_id),
 FOREIGN KEY(course_id,learner_id,scope) REFERENCES public.course_enrolments(course_id,learner_id,scope) ON DELETE CASCADE
);
CREATE INDEX course_progress_lesson_idx ON public.course_lesson_progress(lesson_id);
CREATE TABLE public.course_certificates(
 certificate_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id),
 learner_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 scope text NOT NULL, learner_name text NOT NULL, course_title text NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(), shared boolean NOT NULL DEFAULT false,
 UNIQUE(course_id,learner_id,scope)
);
CREATE INDEX course_awards_idx ON public.course_certificates(learner_id,scope,issued_at DESC);
ALTER TABLE public.course_lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_certificates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_lesson_progress,public.course_certificates FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_task_versions(p_lesson uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY(SELECT activity_id FROM public.course_activities WHERE lesson_id=p_lesson ORDER BY activity_id)
$$;
CREATE FUNCTION public.course_progress_summary(p_course uuid,p_user bigint,p_scope text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('total',count(*),'done',count(p.lesson_id),
   'awarded',EXISTS(SELECT 1 FROM public.course_certificates WHERE course_id=p_course AND learner_id=p_user AND scope=p_scope),
   'percent',coalesce(100*count(p.lesson_id)/nullif(count(*),0),0),
   'completed',coalesce(jsonb_agg(p.lesson_id) FILTER(WHERE p.lesson_id IS NOT NULL),'[]'::jsonb))
 FROM public.course_modules m JOIN public.course_lessons l USING(module_id)
 LEFT JOIN public.course_lesson_progress p ON p.course_id=m.course_id AND p.lesson_id=l.lesson_id
   AND p.learner_id=p_user AND p.scope=p_scope AND p.activities=public.course_task_versions(l.lesson_id)
 WHERE m.course_id=p_course
$$;
CREATE FUNCTION public.course_complete_lesson(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; summary jsonb; pending jsonb; cert uuid;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true);
 IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Preview only' USING ERRCODE='42501'; END IF;
 PERFORM public.course_assert_lesson(p_course,p_lesson);
 PERFORM 1 FROM public.course_enrolments WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Enrolment required' USING ERRCODE='42501'; END IF;
 SELECT jsonb_agg(jsonb_build_object('kind',a.kind,'title',a.title) ORDER BY a.kind) INTO pending
 FROM public.course_activities a WHERE a.lesson_id=p_lesson AND a.course_id=p_course AND
 CASE WHEN a.kind='quiz' THEN NOT EXISTS(
  SELECT 1 FROM public.course_quiz_attempts q WHERE q.activity_id=a.activity_id AND q.learner_id=p_actor
   AND q.scope=p_scope AND q.score*100>=a.pass_percent*a.points)
 ELSE NOT EXISTS(
  SELECT 1 FROM public.course_submissions s WHERE s.activity_id=a.activity_id AND s.learner_id=p_actor
   AND s.scope=p_scope AND s.course_id=p_course AND s.state='graded') END;
 IF pending IS NOT NULL THEN RETURN jsonb_build_object('pending',pending); END IF;
 INSERT INTO public.course_lesson_progress(course_id,learner_id,scope,lesson_id,activities)
 VALUES(p_course,p_actor,p_scope,p_lesson,public.course_task_versions(p_lesson))
 ON CONFLICT(course_id,learner_id,scope,lesson_id) DO UPDATE SET
  activities=excluded.activities,completed_at=excluded.completed_at
 WHERE course_lesson_progress.activities<>excluded.activities;
 summary:=public.course_progress_summary(p_course,p_actor,p_scope);
 IF (summary->>'percent')::integer=100 THEN
   INSERT INTO public.course_certificates(course_id,learner_id,scope,learner_name,course_title)
    SELECT p_course,p_actor,p_scope,full_name,c.title FROM public.users WHERE id=p_actor
    ON CONFLICT(course_id,learner_id,scope) DO NOTHING;
   SELECT certificate_id INTO cert FROM public.course_certificates WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope;
 END IF;
 RETURN jsonb_build_object('progress',summary||jsonb_build_object('awarded',cert IS NOT NULL),'certificateId',cert);
END;
$$;
CREATE FUNCTION public.course_progress_roster(p_actor bigint,p_course uuid,p_scope text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; entries jsonb;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true);
 IF p_actor<>c.tutor_id THEN RAISE EXCEPTION 'Owner only' USING ERRCODE='42501'; END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',r.full_name,'enrolledAt',r.enrolled_at,
   'progress',public.course_progress_summary(p_course,r.learner_id,p_scope)-'completed')
   ORDER BY r.enrolled_at,r.learner_id),'[]'::jsonb) INTO entries FROM (
   SELECT e.learner_id,e.enrolled_at,u.full_name FROM public.course_enrolments e JOIN public.users u ON u.id=e.learner_id
   WHERE e.course_id=p_course AND e.scope=p_scope AND u.account_status='active' AND u.email_verified_at IS NOT NULL
    AND u.role IN ('student','tutor') AND public.course_visible(e.learner_id,p_actor)
   ORDER BY e.enrolled_at,e.learner_id LIMIT 13 OFFSET p_offset) r;
 RETURN jsonb_build_object('items',entries-12,'more',jsonb_array_length(entries)>12);
END;
$$;
CREATE FUNCTION public.course_awards(p_actor bigint,p_scope text,p_offset integer,p_certificate uuid,p_shared boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE entries jsonb;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope);
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR (p_certificate IS NULL)<>(p_shared IS NULL)
 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_certificate IS NOT NULL THEN
   UPDATE public.course_certificates SET shared=p_shared WHERE learner_id=p_actor AND scope=p_scope AND certificate_id=p_certificate;
   IF NOT FOUND THEN RAISE EXCEPTION 'Certificate unavailable' USING ERRCODE='P0404'; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.certificate_id,'name',r.learner_name,'title',r.course_title,
  'issuedAt',r.issued_at,'shared',r.shared) ORDER BY r.issued_at DESC,r.certificate_id),'[]'::jsonb) INTO entries
 FROM (SELECT * FROM public.course_certificates WHERE learner_id=p_actor AND scope=p_scope
  ORDER BY issued_at DESC,certificate_id LIMIT 7 OFFSET p_offset) r;
 RETURN jsonb_build_object('items',entries-6,'more',jsonb_array_length(entries)>6);
END;
$$;
CREATE FUNCTION public.course_verify_certificate(p_certificate uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 SELECT jsonb_build_object('id',c.certificate_id,'name',c.learner_name,'title',c.course_title,'issuedAt',c.issued_at)
 INTO result FROM public.course_certificates c JOIN public.users u ON u.id=c.learner_id
 WHERE c.certificate_id=p_certificate AND c.scope=p_scope AND c.shared AND u.account_status='active'
  AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor');
 IF NOT FOUND THEN RAISE EXCEPTION 'Certificate unavailable' USING ERRCODE='P0404'; END IF;
 RETURN result;
END;
$$;
CREATE OR REPLACE FUNCTION public.course_card(c public.learning_courses,p_actor bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('courseId',(c).course_id,'title',(c).title,'description',(c).description,
    'subject',(c).subject,'level',(c).level,'format',(c).format,'publishedAt',(c).published_at,
    'tutorName',(SELECT full_name FROM public.users WHERE id=(c).tutor_id),
    'isOwner',(c).tutor_id=p_actor,'enrolled',e.learner_id IS NOT NULL,
    'lastLessonId',e.last_lesson_id,'lastOpenedAt',e.last_opened_at,
    'moduleCount',(SELECT count(*) FROM public.course_modules WHERE course_id=(c).course_id),
    'lessonCount',(SELECT count(*) FROM public.course_lessons l JOIN public.course_modules m USING(module_id) WHERE m.course_id=(c).course_id))
    || CASE WHEN e.learner_id IS NOT NULL THEN jsonb_build_object('progress',public.course_progress_summary((c).course_id,p_actor,(c).publication_scope)) ELSE '{}'::jsonb END
    || CASE WHEN (c).tutor_id=p_actor THEN jsonb_build_object('revision',(c).revision,'contentRevision',(c).content_revision,
      'enrolmentCount',(SELECT count(*) FROM public.course_enrolments WHERE course_id=(c).course_id AND scope=(c).publication_scope))
      ELSE '{}'::jsonb END
  FROM (SELECT 1) dummy LEFT JOIN public.course_enrolments e ON e.course_id=(c).course_id
    AND e.scope=(c).publication_scope AND e.learner_id=p_actor;
$$;

REVOKE ALL ON FUNCTION public.course_task_versions(uuid),public.course_progress_summary(uuid,bigint,text),public.course_complete_lesson(bigint,uuid,uuid,text),public.course_progress_roster(bigint,uuid,text,integer),public.course_awards(bigint,text,integer,uuid,boolean),public.course_verify_certificate(uuid,text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_complete_lesson(bigint,uuid,uuid,text),public.course_progress_roster(bigint,uuid,text,integer),public.course_awards(bigint,text,integer,uuid,boolean),public.course_verify_certificate(uuid,text) TO tulinkup_backend;
COMMIT;

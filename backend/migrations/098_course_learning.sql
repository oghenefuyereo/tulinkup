BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.learning_courses DROP CONSTRAINT learning_courses_status_check,
  ADD CONSTRAINT learning_courses_status_check CHECK(status IN ('draft','archived','published')),
  ADD COLUMN publication_scope text,
  ADD COLUMN published_at timestamptz,
  ADD CONSTRAINT course_publication_fields CHECK(
    (status='published' AND format='self_paced' AND publication_scope IS NOT NULL AND published_at IS NOT NULL)
    OR (status<>'published' AND publication_scope IS NULL AND published_at IS NULL));
CREATE INDEX course_catalog_idx ON public.learning_courses(publication_scope,published_at DESC,course_id DESC) WHERE status='published';

CREATE TABLE public.course_enrolments(
  course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE RESTRICT,
  learner_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK(char_length(scope) BETWEEN 1 AND 200),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_lesson_id uuid REFERENCES public.course_lessons(lesson_id) ON DELETE SET NULL,
  last_opened_at timestamptz,
  PRIMARY KEY(course_id,learner_id,scope)
);
CREATE INDEX course_library_idx ON public.course_enrolments(learner_id,scope,enrolled_at DESC);
ALTER TABLE public.course_enrolments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_enrolments FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Keep the old draft status endpoint from skipping the publication checks.
CREATE OR REPLACE FUNCTION public.course_set_draft_status(p_actor bigint,p_course uuid,p_revision integer,p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
    PERFORM public.course_require_manager(p_actor);
    IF p_course IS NULL OR p_revision IS NULL OR p_revision<1 OR p_status IS NULL OR p_status NOT IN ('draft','archived')
    THEN RAISE EXCEPTION 'Invalid draft status.' USING ERRCODE='22023'; END IF;
    SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course not found.' USING ERRCODE='P0404'; END IF;
    IF c.status='published' OR c.revision<>p_revision THEN RAISE EXCEPTION 'Course has changed.' USING ERRCODE='P0409'; END IF;
    IF c.status=p_status THEN RETURN public.course_draft_record(c); END IF;
    UPDATE public.learning_courses SET status=p_status,revision=revision+1,updated_at=clock_timestamp()
      WHERE course_id=p_course AND tutor_id=p_actor RETURNING * INTO c;
    RETURN public.course_draft_record(c);
END;
$$;

CREATE FUNCTION public.course_require_reader(p_actor bigint,p_scope text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF p_scope IS NULL OR char_length(p_scope) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid scope' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.users WHERE id=p_actor AND role IN ('student','tutor')
    AND account_status='active' AND email_verified_at IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Course unavailable' USING ERRCODE='42501'; END IF;
END;
$$;
CREATE FUNCTION public.course_visible(p_actor bigint,p_tutor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT public.course_can_manage(p_tutor) AND NOT EXISTS(
    SELECT 1 FROM public.user_blocks WHERE (blocker_id=p_actor AND blocked_id=p_tutor)
      OR (blocker_id=p_tutor AND blocked_id=p_actor));
$$;
CREATE FUNCTION public.course_readable(p_actor bigint,p_course uuid,p_scope text,p_require_enrolment boolean)
RETURNS public.learning_courses LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
  PERFORM public.course_require_reader(p_actor,p_scope);
  SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND status='published'
    AND publication_scope=p_scope FOR SHARE;
  IF NOT FOUND OR NOT public.course_visible(p_actor,c.tutor_id) THEN
    RAISE EXCEPTION 'Course not found' USING ERRCODE='P0404';
  END IF;
  PERFORM public.course_require_manager(c.tutor_id);
  IF p_require_enrolment IS NOT FALSE AND c.tutor_id<>p_actor AND NOT EXISTS(
    SELECT 1 FROM public.course_enrolments WHERE learner_id=p_actor AND course_id=p_course AND scope=p_scope)
  THEN RAISE EXCEPTION 'Enrolment required' USING ERRCODE='42501'; END IF;
  RETURN c;
END;
$$;
CREATE FUNCTION public.course_card(c public.learning_courses,p_actor bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('courseId',(c).course_id,'title',(c).title,'description',(c).description,
    'subject',(c).subject,'level',(c).level,'format',(c).format,'publishedAt',(c).published_at,
    'tutorName',(SELECT full_name FROM public.users WHERE id=(c).tutor_id),
    'isOwner',(c).tutor_id=p_actor,'enrolled',e.learner_id IS NOT NULL,
    'lastLessonId',e.last_lesson_id,'lastOpenedAt',e.last_opened_at,
    'moduleCount',(SELECT count(*) FROM public.course_modules WHERE course_id=(c).course_id),
    'lessonCount',(SELECT count(*) FROM public.course_lessons l JOIN public.course_modules m USING(module_id) WHERE m.course_id=(c).course_id))
    || CASE WHEN (c).tutor_id=p_actor THEN jsonb_build_object('revision',(c).revision,'contentRevision',(c).content_revision,
      'enrolmentCount',(SELECT count(*) FROM public.course_enrolments WHERE course_id=(c).course_id AND scope=(c).publication_scope))
      ELSE '{}'::jsonb END
  FROM (SELECT 1) dummy LEFT JOIN public.course_enrolments e ON e.course_id=(c).course_id
    AND e.scope=(c).publication_scope AND e.learner_id=p_actor;
$$;

CREATE FUNCTION public.course_publication(p_actor bigint,p_course uuid,p_revision integer,p_content integer,p_publish boolean,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
  PERFORM public.course_require_reader(p_actor,p_scope);
  PERFORM public.course_require_manager(p_actor);
  SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Course not found' USING ERRCODE='P0404'; END IF;
  IF p_publish IS NULL OR p_revision IS DISTINCT FROM c.revision OR p_content IS DISTINCT FROM c.content_revision
     OR (p_publish AND c.status<>'draft') OR (NOT p_publish AND (c.status<>'published' OR c.publication_scope IS DISTINCT FROM p_scope))
  THEN RAISE EXCEPTION 'Refresh course' USING ERRCODE='P0409'; END IF;
  IF p_publish THEN
    IF c.format<>'self_paced' OR c.description !~ '[^[:space:]]' OR NOT EXISTS(
      SELECT 1 FROM public.course_modules WHERE course_id=p_course)
      OR EXISTS(SELECT 1 FROM public.course_modules m WHERE m.course_id=p_course AND NOT EXISTS(
        SELECT 1 FROM public.course_lessons l WHERE l.module_id=m.module_id))
      OR EXISTS(SELECT 1 FROM public.course_lessons l JOIN public.course_modules m USING(module_id)
        WHERE m.course_id=p_course AND l.body !~ '[^[:space:]]' AND NOT EXISTS(
          SELECT 1 FROM public.course_media a WHERE a.lesson_id=l.lesson_id AND a.scope=p_scope AND a.state='ready'))
      OR EXISTS(SELECT 1 FROM public.course_media a JOIN public.course_lessons l USING(lesson_id)
        JOIN public.course_modules m USING(module_id) WHERE m.course_id=p_course AND a.state<>'deleted'
        AND (a.scope<>p_scope OR a.state<>'ready'))
    THEN RAISE EXCEPTION 'Course incomplete' USING ERRCODE='P0422'; END IF;
  END IF;
  UPDATE public.learning_courses SET status=CASE WHEN p_publish THEN 'published' ELSE 'draft' END,
    publication_scope=CASE WHEN p_publish THEN p_scope END,published_at=CASE WHEN p_publish THEN clock_timestamp() END,
    revision=revision+1,updated_at=clock_timestamp() WHERE course_id=p_course RETURNING * INTO c;
  RETURN jsonb_build_object('courseId',c.course_id,'status',c.status,'revision',c.revision);
END;
$$;

CREATE FUNCTION public.course_catalog(p_actor bigint,p_scope text,p_view text,p_query text,p_level text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE items jsonb; n integer;
BEGIN
  PERFORM public.course_require_reader(p_actor,p_scope);
  IF p_view IS NULL OR p_view NOT IN ('discover','learning','teaching') OR p_query IS NULL OR length(p_query)>100
    OR p_level IS NULL OR p_level NOT IN ('','all','beginner','intermediate','advanced') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000
  THEN RAISE EXCEPTION 'Invalid filter' USING ERRCODE='22023'; END IF;
  IF p_view='teaching' THEN PERFORM public.course_require_manager(p_actor); END IF;
  WITH selected AS (
    SELECT c.course_id,CASE WHEN p_view='learning' THEN coalesce(e.last_opened_at,e.enrolled_at) ELSE c.published_at END AS sort_time
    FROM public.learning_courses c JOIN public.users u ON u.id=c.tutor_id
    LEFT JOIN public.course_enrolments e ON e.course_id=c.course_id AND e.learner_id=p_actor AND e.scope=p_scope
    WHERE c.status='published' AND c.publication_scope=p_scope AND public.course_visible(p_actor,c.tutor_id)
      AND (p_view='discover' OR (p_view='learning' AND e.learner_id IS NOT NULL) OR (p_view='teaching' AND c.tutor_id=p_actor))
      AND (p_level='' OR c.level=p_level)
      AND strpos(lower(c.title||' '||c.subject||' '||u.full_name),lower(btrim(p_query)))>0
    ORDER BY sort_time DESC,c.course_id DESC LIMIT 13 OFFSET p_offset
  ), ranked AS (
    SELECT s.course_id,row_number() OVER(ORDER BY s.sort_time DESC,s.course_id DESC) AS pos FROM selected s
  )
  SELECT coalesce(jsonb_agg(public.course_card(c,p_actor) ORDER BY x.pos) FILTER(WHERE x.pos<=12),'[]'::jsonb),count(*)::integer
    INTO items,n FROM ranked x JOIN public.learning_courses c ON c.course_id=x.course_id;
  RETURN jsonb_build_object('courses',items,'hasMore',n>12 AND p_offset+12<=100000);
END;
$$;
CREATE FUNCTION public.course_overview(p_actor bigint,p_course uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; outline jsonb;
BEGIN
  c:=public.course_readable(p_actor,p_course,p_scope,false);
  SELECT jsonb_agg(jsonb_build_object('title',m.title,'lessons',(
    SELECT jsonb_agg(jsonb_build_object('lessonId',l.lesson_id,'title',l.title) ORDER BY l.position)
    FROM public.course_lessons l WHERE l.module_id=m.module_id)) ORDER BY m.position)
    INTO outline FROM public.course_modules m WHERE m.course_id=p_course;
  RETURN jsonb_build_object('course',public.course_card(c,p_actor),'modules',outline);
END;
$$;
CREATE FUNCTION public.course_enrol(p_actor bigint,p_course uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
  c:=public.course_readable(p_actor,p_course,p_scope,false);
  IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Owner cannot enrol' USING ERRCODE='P0409'; END IF;
  INSERT INTO public.course_enrolments(course_id,learner_id,scope) VALUES(p_course,p_actor,p_scope)
    ON CONFLICT(course_id,learner_id,scope) DO NOTHING;
  RETURN jsonb_build_object('enrolled',true);
END;
$$;
CREATE FUNCTION public.course_study(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; chosen uuid; result jsonb;
BEGIN
  c:=public.course_readable(p_actor,p_course,p_scope,true);
  chosen:=coalesce(p_lesson,(SELECT last_lesson_id FROM public.course_enrolments
      WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope),
    (SELECT l.lesson_id FROM public.course_lessons l JOIN public.course_modules m USING(module_id)
      WHERE m.course_id=p_course ORDER BY m.position,l.position LIMIT 1));
  PERFORM public.course_assert_lesson(p_course,chosen);
  SELECT jsonb_build_object('lessonId',l.lesson_id,'title',l.title,'body',l.body,
    'links',coalesce((SELECT jsonb_agg(jsonb_build_object('title',r.title,'url',r.url) ORDER BY r.created_at,r.link_id)
      FROM public.course_lesson_links r WHERE r.lesson_id=chosen),'[]'::jsonb),
    'media',coalesce((SELECT jsonb_agg(jsonb_build_object('mediaId',a.media_id,'title',a.title,'kind',a.kind,'durationSeconds',a.duration_seconds)
      ORDER BY a.created_at,a.media_id) FROM public.course_media a WHERE a.lesson_id=chosen AND a.scope=p_scope AND a.state='ready'),'[]'::jsonb))
    INTO result FROM public.course_lessons l WHERE l.lesson_id=chosen;
  UPDATE public.course_enrolments SET last_lesson_id=chosen,last_opened_at=clock_timestamp()
    WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope;
  RETURN public.course_overview(p_actor,p_course,p_scope)||jsonb_build_object('lesson',result);
END;
$$;
CREATE FUNCTION public.course_study_media(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  PERFORM public.course_readable(p_actor,p_course,p_scope,true);
  PERFORM public.course_assert_lesson(p_course,p_lesson);
  SELECT * INTO a FROM public.course_media WHERE lesson_id=p_lesson AND media_id=p_media AND scope=p_scope AND state='ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'Media not found' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('kind',a.kind,'playbackId',a.playback_id,'objectKey',a.object_key);
END;
$$;
REVOKE ALL ON FUNCTION public.course_require_reader(bigint,text),public.course_visible(bigint,bigint),
  public.course_readable(bigint,uuid,text,boolean),public.course_card(public.learning_courses,bigint),
  public.course_publication(bigint,uuid,integer,integer,boolean,text),public.course_catalog(bigint,text,text,text,text,integer),
  public.course_overview(bigint,uuid,text),public.course_enrol(bigint,uuid,text),public.course_study(bigint,uuid,uuid,text),
  public.course_study_media(bigint,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_publication(bigint,uuid,integer,integer,boolean,text),public.course_catalog(bigint,text,text,text,text,integer),
  public.course_overview(bigint,uuid,text),public.course_enrol(bigint,uuid,text),public.course_study(bigint,uuid,uuid,text),
  public.course_study_media(bigint,uuid,uuid,uuid,text) TO tulinkup_backend;
COMMIT;

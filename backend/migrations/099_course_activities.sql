BEGIN;
SET LOCAL lock_timeout='5s';

-- Each save creates an immutable version. Detaching an activity keeps its
-- history without leaving a foreign key to a subsequently deleted lesson.
CREATE TABLE public.course_activities(
  activity_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE RESTRICT,
  lesson_id uuid REFERENCES public.course_lessons(lesson_id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK(kind IN ('quiz','assignment','project','final_project')),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 150),
  instructions text NOT NULL CHECK(char_length(instructions)<=4000),
  criteria text NOT NULL CHECK(char_length(criteria)<=2000),
  points integer NOT NULL CHECK(points BETWEEN 1 AND 1000),
  pass_percent integer CHECK(pass_percent BETWEEN 0 AND 100),
  questions jsonb NOT NULL CHECK(jsonb_typeof(questions)='array'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  retired_at timestamptz,
  CHECK((lesson_id IS NULL)=(retired_at IS NOT NULL)),
  CHECK((kind='quiz' AND pass_percent IS NOT NULL AND jsonb_array_length(questions) BETWEEN 1 AND 10 AND points=jsonb_array_length(questions))
     OR (kind<>'quiz' AND pass_percent IS NULL AND questions='[]'::jsonb)),
  UNIQUE(lesson_id,kind)
);
CREATE INDEX course_activities_course_idx ON public.course_activities(course_id,lesson_id);
CREATE TABLE public.course_quiz_attempts(
  activity_id uuid NOT NULL REFERENCES public.course_activities(activity_id) ON DELETE RESTRICT,
  learner_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK(char_length(scope) BETWEEN 1 AND 200),
  attempt_id uuid NOT NULL,
  answers jsonb NOT NULL CHECK(jsonb_typeof(answers)='array'),
  score integer NOT NULL CHECK(score BETWEEN 0 AND 10),
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(activity_id,learner_id,scope,attempt_id)
);
CREATE INDEX course_quiz_learner_idx ON public.course_quiz_attempts(learner_id,scope,activity_id,submitted_at DESC);
ALTER TABLE public.course_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_quiz_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_activities,public.course_quiz_attempts FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_activity_valid(p_kind text,p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE q jsonb; opt jsonb; opts text[]; value_text text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('quiz','assignment','project','final_project')
     OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF jsonb_typeof(p->'title') IS DISTINCT FROM 'string' OR (p->>'title') !~ '[^[:space:]]'
     OR length(p->>'title')>150 OR jsonb_typeof(p->'instructions') IS DISTINCT FROM 'string'
     OR length(p->>'instructions')>4000 THEN RETURN false; END IF;
  IF p_kind<>'quiz' THEN
    RETURN (p-ARRAY['title','instructions','criteria','points'])='{}'::jsonb
      AND (p->>'instructions') ~ '[^[:space:]]'
      AND jsonb_typeof(p->'criteria')='string' AND length(p->>'criteria')<=2000
      AND jsonb_typeof(p->'points')='number' AND p->>'points' ~ '^([1-9][0-9]{0,2}|1000)$';
  END IF;
  IF p-ARRAY['title','instructions','questions','passPercent']<>'{}'::jsonb
    OR jsonb_typeof(p->'passPercent') IS DISTINCT FROM 'number' OR p->>'passPercent' !~ '^([0-9]|[1-9][0-9]|100)$'
    OR jsonb_typeof(p->'questions') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p->'questions') NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
  FOR q IN SELECT value FROM jsonb_array_elements(p->'questions') LOOP
    IF jsonb_typeof(q)<>'object' THEN RETURN false; END IF;
    IF q-ARRAY['prompt','options','correct']<>'{}'::jsonb
      OR jsonb_typeof(q->'prompt') IS DISTINCT FROM 'string' OR length(q->>'prompt')>300 OR q->>'prompt' !~ '[^[:space:]]'
      OR jsonb_typeof(q->'options') IS DISTINCT FROM 'array'
      OR jsonb_typeof(q->'correct') IS DISTINCT FROM 'number' OR q->>'correct' !~ '^[0-3]$' THEN RETURN false; END IF;
    IF jsonb_array_length(q->'options') NOT BETWEEN 2 AND 4 OR (q->>'correct')::integer>=jsonb_array_length(q->'options') THEN RETURN false; END IF;
    opts:=ARRAY[]::text[];
    FOR opt IN SELECT value FROM jsonb_array_elements(q->'options') LOOP
      value_text:=lower(btrim(opt#>>'{}'));
      IF jsonb_typeof(opt)<>'string' OR value_text !~ '[^[:space:]]' OR length(opt#>>'{}')>120 OR value_text=ANY(opts) THEN RETURN false; END IF;
      opts:=array_append(opts,value_text);
    END LOOP;
  END LOOP;
  RETURN true;
END;
$$;

CREATE FUNCTION public.course_activity_save(p_actor bigint,p_course uuid,p_lesson uuid,p_revision integer,p_kind text,p_previous uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; prior uuid; fresh uuid; new_revision integer;
BEGIN
  c:=public.course_lock_draft(p_actor,p_course);
  PERFORM public.course_assert_lesson(p_course,p_lesson);
  IF p_revision IS DISTINCT FROM c.content_revision THEN RAISE EXCEPTION 'Refresh the draft' USING ERRCODE='P0409'; END IF;
  SELECT activity_id INTO prior FROM public.course_activities WHERE course_id=p_course AND lesson_id=p_lesson AND kind=p_kind;
  IF prior IS DISTINCT FROM p_previous THEN RAISE EXCEPTION 'Activity changed' USING ERRCODE='P0409'; END IF;
  IF (p_data IS NULL AND prior IS NULL) OR (p_data IS NOT NULL AND public.course_activity_valid(p_kind,p_data) IS NOT TRUE)
  THEN RAISE EXCEPTION 'Invalid activity' USING ERRCODE='22023'; END IF;
  IF prior IS NOT NULL THEN
    UPDATE public.course_activities SET lesson_id=NULL,retired_at=clock_timestamp() WHERE activity_id=prior;
  END IF;
  IF p_data IS NOT NULL THEN
    INSERT INTO public.course_activities(course_id,lesson_id,kind,title,instructions,criteria,points,pass_percent,questions)
      VALUES(p_course,p_lesson,p_kind,btrim(p_data->>'title'),p_data->>'instructions',coalesce(p_data->>'criteria',''),
        CASE WHEN p_kind='quiz' THEN jsonb_array_length(p_data->'questions') ELSE (p_data->>'points')::integer END,
        (p_data->>'passPercent')::integer,coalesce(p_data->'questions','[]'::jsonb)) RETURNING activity_id INTO fresh;
  END IF;
  UPDATE public.learning_courses SET content_revision=content_revision+1,updated_at=clock_timestamp()
    WHERE course_id=p_course RETURNING content_revision INTO new_revision;
  RETURN jsonb_build_object('activityId',fresh,'revision',new_revision);
END;
$$;

CREATE FUNCTION public.course_quiz_summary(p_activity uuid,p_actor bigint,p_scope text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('attempts',count(*),'best',max(a.score),
    'latest',(SELECT b.score FROM public.course_quiz_attempts b WHERE b.activity_id=p_activity
      AND b.learner_id=p_actor AND b.scope=p_scope ORDER BY b.submitted_at DESC,b.attempt_id DESC LIMIT 1))
    FROM public.course_quiz_attempts a WHERE a.activity_id=p_activity AND a.learner_id=p_actor AND a.scope=p_scope;
$$;
-- Only the private builder passes p_author=true. Explicit allowlist for learner questions.
CREATE FUNCTION public.course_lesson_activities(p_lesson uuid,p_actor bigint,p_scope text,p_author boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('activityId',a.activity_id,'kind',a.kind,'title',a.title,
    'instructions',a.instructions,'criteria',a.criteria,'points',a.points,'passPercent',a.pass_percent,
    'questions',CASE WHEN p_author THEN a.questions ELSE coalesce((SELECT jsonb_agg(
        jsonb_build_object('prompt',x.q->'prompt','options',x.q->'options') ORDER BY x.n)
        FROM jsonb_array_elements(a.questions) WITH ORDINALITY x(q,n)),'[]'::jsonb) END,
    'summary',CASE WHEN NOT p_author AND a.kind='quiz' THEN public.course_quiz_summary(a.activity_id,p_actor,p_scope) END)
    ORDER BY CASE a.kind WHEN 'quiz' THEN 1 WHEN 'assignment' THEN 2 WHEN 'project' THEN 3 ELSE 4 END),'[]'::jsonb)
  FROM public.course_activities a WHERE a.lesson_id=p_lesson;
$$;
CREATE FUNCTION public.course_quiz_submit(p_actor bigint,p_course uuid,p_lesson uuid,p_activity uuid,p_attempt uuid,p_answers jsonb,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; a public.course_activities%ROWTYPE; saved public.course_quiz_attempts%ROWTYPE;
  idx integer; score_value integer:=0; q jsonb; answer integer;
BEGIN
  c:=public.course_readable(p_actor,p_course,p_scope,true);
  IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Preview only' USING ERRCODE='42501'; END IF;
  PERFORM public.course_assert_lesson(p_course,p_lesson);
  SELECT * INTO a FROM public.course_activities WHERE activity_id=p_activity AND course_id=p_course AND lesson_id=p_lesson AND kind='quiz';
  IF NOT FOUND THEN RAISE EXCEPTION 'Quiz unavailable' USING ERRCODE='P0404'; END IF;
  IF p_attempt IS NULL OR jsonb_typeof(p_answers) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid submission' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_answers)<>a.points THEN RAISE EXCEPTION 'Answer every question' USING ERRCODE='22023'; END IF;
  FOR idx IN 0..(a.points-1) LOOP
    q:=a.questions->idx;
    IF jsonb_typeof(p_answers->idx)<>'number' OR p_answers->>idx !~ '^[0-3]$' THEN RAISE EXCEPTION 'Invalid choice' USING ERRCODE='22023'; END IF;
    answer:=(p_answers->>idx)::integer;
    IF answer>=jsonb_array_length(q->'options') THEN RAISE EXCEPTION 'Invalid choice' USING ERRCODE='22023'; END IF;
    IF answer=(q->>'correct')::integer THEN score_value:=score_value+1; END IF;
  END LOOP;
  INSERT INTO public.course_quiz_attempts(activity_id,learner_id,scope,attempt_id,answers,score)
    VALUES(p_activity,p_actor,p_scope,p_attempt,p_answers,score_value) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT saved FROM public.course_quiz_attempts WHERE activity_id=p_activity AND learner_id=p_actor
    AND scope=p_scope AND attempt_id=p_attempt;
  IF saved.answers IS DISTINCT FROM p_answers THEN RAISE EXCEPTION 'Attempt already submitted' USING ERRCODE='P0409'; END IF;
  RETURN jsonb_build_object('score',saved.score,'points',a.points,'passed',saved.score*100>=a.points*a.pass_percent,
    'summary',public.course_quiz_summary(p_activity,p_actor,p_scope));
END;
$$;
REVOKE ALL ON FUNCTION public.course_activity_valid(text,jsonb),public.course_quiz_summary(uuid,bigint,text),
  public.course_lesson_activities(uuid,bigint,text,boolean),public.course_activity_save(bigint,uuid,uuid,integer,text,uuid,jsonb),
  public.course_quiz_submit(bigint,uuid,uuid,uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_activity_save(bigint,uuid,uuid,integer,text,uuid,jsonb),
  public.course_quiz_submit(bigint,uuid,uuid,uuid,uuid,jsonb,text) TO tulinkup_backend;

-- Preserve the existing route permissions and include activities on the selected lesson.
CREATE OR REPLACE FUNCTION public.course_builder(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; v_modules jsonb; v_lesson jsonb:=NULL;
BEGIN
  c:=public.course_lock_draft(p_actor,p_course);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('moduleId',m.module_id,'title',m.title,'description',m.description,'position',m.position,
    'lessons',COALESCE((SELECT jsonb_agg(jsonb_build_object('lessonId',l.lesson_id,'title',l.title,'position',l.position) ORDER BY l.position)
      FROM public.course_lessons l WHERE l.module_id=m.module_id),'[]'::jsonb)) ORDER BY m.position),'[]'::jsonb)
    INTO v_modules FROM public.course_modules m WHERE m.course_id=p_course;
  IF p_lesson IS NOT NULL THEN
    PERFORM public.course_assert_lesson(p_course,p_lesson);
    SELECT jsonb_build_object('lessonId',l.lesson_id,'moduleId',l.module_id,'title',l.title,'body',l.body,
      'activities',public.course_lesson_activities(l.lesson_id,p_actor,p_scope,true),
      'links',COALESCE((SELECT jsonb_agg(jsonb_build_object('linkId',r.link_id,'title',r.title,'url',r.url) ORDER BY r.created_at,r.link_id)
        FROM public.course_lesson_links r WHERE r.lesson_id=l.lesson_id),'[]'::jsonb),
      'media',COALESCE((SELECT jsonb_agg(public.course_media_record(a) ORDER BY a.created_at,a.media_id)
        FROM public.course_media a WHERE a.lesson_id=l.lesson_id AND a.scope=p_scope AND a.state<>'deleted'),'[]'::jsonb))
      INTO v_lesson FROM public.course_lessons l WHERE l.lesson_id=p_lesson;
  END IF;
  RETURN jsonb_build_object('course',public.course_draft_record(c),'revision',c.content_revision,'modules',v_modules,'lesson',v_lesson);
END;
$$;
CREATE OR REPLACE FUNCTION public.course_study(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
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
    'activities',public.course_lesson_activities(l.lesson_id,p_actor,p_scope,false),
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
CREATE OR REPLACE FUNCTION public.course_publication(p_actor bigint,p_course uuid,p_revision integer,p_content integer,p_publish boolean,p_scope text)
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
        WHERE m.course_id=p_course AND l.body !~ '[^[:space:]]'
        AND NOT EXISTS(SELECT 1 FROM public.course_activities x WHERE x.lesson_id=l.lesson_id)
        AND NOT EXISTS(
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
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.course_submissions(
 submission_id uuid PRIMARY KEY,
 course_id uuid NOT NULL,
 activity_id uuid NOT NULL REFERENCES public.course_activities(activity_id),
 learner_id bigint NOT NULL,
 scope text NOT NULL,
 attempt integer NOT NULL CHECK(attempt>0),
 response text CHECK(length(response) BETWEEN 1 AND 6000),
 file_key text UNIQUE,
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'submitted' CHECK(state IN ('submitted','revise','graded')),
 marks integer CHECK(marks BETWEEN 0 AND 1000),
 feedback text CHECK(length(feedback) BETWEEN 1 AND 2000),
 reviewed_at timestamptz,
 FOREIGN KEY(course_id,learner_id,scope) REFERENCES public.course_enrolments(course_id,learner_id,scope) ON DELETE CASCADE,
 UNIQUE(activity_id,scope,learner_id,attempt),
 CHECK((response IS NULL)<>(file_key IS NULL)),
 CHECK((state='graded')=(marks IS NOT NULL)),
 CHECK((state='submitted')=(feedback IS NULL) AND (state='submitted')=(reviewed_at IS NULL))
);
CREATE INDEX course_work_queue ON public.course_submissions(course_id,scope,state,submitted_at DESC);
ALTER TABLE public.course_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_submissions FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_work(p_actor bigint,p_course uuid,p_scope text,p_action text,p_activity uuid,
 p_id uuid,p_text text,p_key text,p_number integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 c public.learning_courses%ROWTYPE; a public.course_activities%ROWTYPE;
 w public.course_submissions%ROWTYPE; own boolean; items jsonb; n integer;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true);
 own:=c.tutor_id=p_actor;
 IF p_action IN ('list','pending') THEN
   IF p_number IS NULL OR p_number NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid offset' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(q.item ORDER BY q.ts DESC,q.sid),'[]'::jsonb) INTO items FROM (
    SELECT s.submitted_at ts,s.submission_id sid,jsonb_build_object(
      'submissionId',s.submission_id,'attempt',s.attempt,'title',b.title,'kind',b.kind,
      'instructions',b.instructions,'criteria',b.criteria,'retired',b.lesson_id IS NULL,
      'name',CASE WHEN own THEN u.full_name END,'response',s.response,'pdf',s.file_key IS NOT NULL,
      'state',s.state,'feedback',s.feedback,'marks',s.marks,'points',b.points,'submittedAt',s.submitted_at) item
    FROM public.course_submissions s JOIN public.course_activities b USING(activity_id)
    JOIN public.users u ON u.id=s.learner_id
    WHERE s.course_id=p_course AND s.scope=p_scope AND (own OR s.learner_id=p_actor)
      AND (p_activity IS NULL OR s.activity_id=p_activity) AND (p_action='list' OR s.state='submitted')
      AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
      AND public.course_visible(s.learner_id,c.tutor_id)
    ORDER BY s.submitted_at DESC,s.submission_id LIMIT 11 OFFSET p_number
   ) q;
   RETURN jsonb_build_object('items',items-10,'more',jsonb_array_length(items)>10);
 END IF;
 IF p_id IS NULL THEN RAISE EXCEPTION 'Invalid submission' USING ERRCODE='22023'; END IF;
 IF p_action IN ('check','submit') THEN
   IF own THEN RAISE EXCEPTION 'Preview only' USING ERRCODE='42501'; END IF;
   SELECT * INTO a FROM public.course_activities WHERE activity_id=p_activity AND course_id=p_course
    AND lesson_id IS NOT NULL AND kind<>'quiz';
   IF NOT FOUND THEN RAISE EXCEPTION 'Task missing' USING ERRCODE='P0404'; END IF;
   IF (p_text IS NULL)=(p_key IS NULL) OR length(p_text)>6000 OR p_text !~ '[^[:space:]]'
     OR (p_key IS NOT NULL AND (p_key !~ '^[a-f0-9]{64}[.]pdf$' OR length(p_key)<>68))
   THEN RAISE EXCEPTION 'Invalid work' USING ERRCODE='22023'; END IF;
   PERFORM 1 FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'No enrolment' USING ERRCODE='42501'; END IF;
   SELECT * INTO w FROM public.course_submissions WHERE submission_id=p_id;
   IF FOUND THEN
     IF w.learner_id=p_actor AND w.activity_id=p_activity AND w.scope=p_scope
        AND w.response IS NOT DISTINCT FROM p_text AND w.file_key IS NOT DISTINCT FROM p_key
     THEN RETURN jsonb_build_object('saved',true); END IF;
     RAISE EXCEPTION 'Changed request' USING ERRCODE='P0409';
   END IF;
   SELECT * INTO w FROM public.course_submissions WHERE activity_id=p_activity AND learner_id=p_actor AND scope=p_scope ORDER BY attempt DESC LIMIT 1;
   IF FOUND AND w.state<>'revise' THEN RAISE EXCEPTION 'Already submitted' USING ERRCODE='P0409'; END IF;
   n:=coalesce(w.attempt,0)+1;
   IF p_action='check' THEN RETURN jsonb_build_object('saved',false); END IF;
   INSERT INTO public.course_submissions(submission_id,course_id,activity_id,learner_id,scope,response,file_key,attempt)
     VALUES(p_id,p_course,p_activity,p_actor,p_scope,p_text,p_key,n);
   RETURN jsonb_build_object('saved',true);
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('download','grade','revise') THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM public.course_submissions WHERE submission_id=p_id AND course_id=p_course
   AND scope=p_scope AND (own OR learner_id=p_actor) FOR UPDATE;
 IF NOT FOUND OR NOT public.course_visible(w.learner_id,c.tutor_id) THEN RAISE EXCEPTION 'Work missing' USING ERRCODE='P0404'; END IF;
 PERFORM public.course_require_reader(w.learner_id,p_scope);
 IF p_action='download' THEN
   IF w.file_key IS NULL THEN RAISE EXCEPTION 'File missing' USING ERRCODE='P0404'; END IF;
   RETURN jsonb_build_object('key',w.file_key);
 END IF;
 IF NOT own THEN RAISE EXCEPTION 'Owner only' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.course_activities WHERE activity_id=w.activity_id AND course_id=p_course;
 IF p_text IS NULL OR p_text !~ '[^[:space:]]' OR length(p_text)>2000
    OR (p_action='grade' AND (p_number IS NULL OR p_number NOT BETWEEN 0 AND a.points))
    OR (p_action='revise' AND (p_number IS NOT NULL OR a.lesson_id IS NULL))
 THEN RAISE EXCEPTION 'Invalid assessment' USING ERRCODE='22023'; END IF;
 IF w.state<>'submitted' THEN
   IF w.feedback=p_text AND w.marks IS NOT DISTINCT FROM p_number THEN RETURN jsonb_build_object('saved',true); END IF;
   RAISE EXCEPTION 'Already reviewed' USING ERRCODE='P0409';
 END IF;
 UPDATE public.course_submissions SET state=CASE WHEN p_action='grade' THEN 'graded' ELSE 'revise' END,
   feedback=p_text,marks=p_number,reviewed_at=clock_timestamp() WHERE submission_id=p_id;
 RETURN jsonb_build_object('saved',true);
END;
$$;
REVOKE ALL ON FUNCTION public.course_work(bigint,uuid,text,text,uuid,uuid,text,text,integer) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_work(bigint,uuid,text,text,uuid,uuid,text,text,integer) TO tulinkup_backend;
COMMIT;

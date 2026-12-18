BEGIN;
SET LOCAL lock_timeout='5s';

-- Preserve existing completion semantics unless a tutor opts in before enrolment.
ALTER TABLE public.learning_courses ADD COLUMN manual_pass_percent integer NOT NULL DEFAULT 0
 CHECK(manual_pass_percent BETWEEN 0 AND 100);

CREATE TABLE public.course_makeups(
 request_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 session_id uuid NOT NULL REFERENCES public.course_live_sessions(session_id) ON DELETE RESTRICT,
 course_id uuid NOT NULL, learner_id bigint NOT NULL, scope text NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','scheduled','completed','declined')),
 starts_at timestamptz, minutes integer CHECK(minutes BETWEEN 15 AND 120),
 instructor_note text CHECK(length(btrim(instructor_note)) BETWEEN 1 AND 1000),
 reviewed_by bigint REFERENCES public.users(id),
 version uuid NOT NULL DEFAULT gen_random_uuid(),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(session_id,learner_id,scope),
 FOREIGN KEY(course_id,learner_id,scope) REFERENCES public.course_enrolments(course_id,learner_id,scope) ON DELETE CASCADE,
 CHECK((starts_at IS NULL)=(minutes IS NULL)),
 CHECK(state NOT IN ('scheduled','completed') OR starts_at IS NOT NULL),
 CHECK(state='requested' OR (instructor_note IS NOT NULL AND reviewed_by IS NOT NULL))
);
CREATE INDEX course_makeup_queue ON public.course_makeups(course_id,scope,requested_at DESC,request_id);
ALTER TABLE public.course_makeups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_makeups FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Results include only active activity versions; quiz best attempt and latest manual attempt.
CREATE FUNCTION public.course_grade_items(p_course uuid,p_learner bigint,p_scope text,p_min integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('activityId',a.activity_id,'lessonId',a.lesson_id,
   'lesson',l.title,'title',a.title,'kind',a.kind,'points',a.points,'marks',g.marks,
   'passPercent',coalesce(a.pass_percent,p_min),
   'state',CASE WHEN g.marks IS NOT NULL THEN CASE WHEN g.marks*100>=coalesce(a.pass_percent,p_min)*a.points THEN 'passed' ELSE 'not_passed' END
     ELSE coalesce(w.state,'not_started') END)
   ORDER BY m.position,l.position,a.kind),'[]'::jsonb)
 FROM public.course_activities a JOIN public.course_lessons l USING(lesson_id)
 JOIN public.course_modules m USING(module_id)
 LEFT JOIN LATERAL (SELECT max(q.score) AS marks FROM public.course_quiz_attempts q
   WHERE q.activity_id=a.activity_id AND q.learner_id=p_learner AND q.scope=p_scope) q ON a.kind='quiz'
 LEFT JOIN LATERAL (SELECT s.state,s.marks FROM public.course_submissions s
   WHERE s.activity_id=a.activity_id AND s.course_id=p_course AND s.learner_id=p_learner AND s.scope=p_scope
   ORDER BY s.attempt DESC LIMIT 1) w ON a.kind<>'quiz'
 CROSS JOIN LATERAL (SELECT CASE WHEN a.kind='quiz' THEN q.marks ELSE w.marks END AS marks) g
 WHERE a.course_id=p_course AND m.course_id=p_course
$$;

CREATE FUNCTION public.course_gradebook(p_actor bigint,p_course uuid,p_scope text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; result jsonb;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope);
 SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor AND status='draft' FOR SHARE;
 IF FOUND THEN PERFORM public.course_require_manager(p_actor);
 ELSE c:=public.course_readable(p_actor,p_course,p_scope,true); END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('learnerId',e.learner_id::text,'name',e.full_name,
   'grades',public.course_grade_items(p_course,e.learner_id,p_scope,c.manual_pass_percent)) ORDER BY e.learner_id),'[]'::jsonb)
 INTO result FROM (
 SELECT e.learner_id,u.full_name FROM public.course_enrolments e JOIN public.users u ON u.id=e.learner_id
 WHERE e.course_id=p_course AND e.scope=p_scope AND (c.tutor_id=p_actor OR e.learner_id=p_actor)
   AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
   AND public.course_visible(e.learner_id,c.tutor_id)
 ORDER BY e.learner_id LIMIT 7 OFFSET p_offset) e;
 RETURN jsonb_build_object('items',result-6,'more',jsonb_array_length(result)>6,'manualPassPercent',c.manual_pass_percent,
   'canEdit',c.tutor_id=p_actor AND NOT EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course));
END;
$$;

CREATE FUNCTION public.course_completion_policy(p_actor bigint,p_course uuid,p_scope text,p_min integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope);
 PERFORM public.course_require_manager(p_actor);
 SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor
 AND (status='draft' OR (status='published' AND publication_scope=p_scope)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Course missing' USING ERRCODE='P0404'; END IF;
 IF p_min IS NULL OR p_min NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'Invalid threshold' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course) THEN RAISE EXCEPTION 'Policy locked' USING ERRCODE='P0409'; END IF;
 UPDATE public.learning_courses SET manual_pass_percent=p_min,updated_at=clock_timestamp() WHERE course_id=p_course;
 RETURN jsonb_build_object('manualPassPercent',p_min);
END;
$$;

CREATE FUNCTION public.course_makeup(p_actor bigint,p_course uuid,p_scope text,p_action text,p_lesson uuid,
 p_request uuid,p_version uuid,p_note text,p_start timestamptz,p_minutes integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; x public.course_live_sessions%ROWTYPE; r public.course_makeups%ROWTYPE;
 result jsonb; own boolean;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true); own:=c.tutor_id=p_actor;
 IF p_action='list' THEN
   IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(q.item ORDER BY q.requested_at DESC,q.request_id),'[]'::jsonb) INTO result FROM (
    SELECT k.requested_at,k.request_id,jsonb_build_object('requestId',k.request_id,'version',k.version,'lessonId',s.lesson_id,
     'title',l.title,'name',CASE WHEN own THEN u.full_name END,'reason',k.reason,'state',k.state,
     'startsAt',k.starts_at,'minutes',k.minutes,'note',k.instructor_note) item
    FROM public.course_makeups k JOIN public.course_live_sessions s USING(session_id)
    JOIN public.course_lessons l USING(lesson_id) JOIN public.users u ON u.id=k.learner_id
    WHERE k.course_id=p_course AND k.scope=p_scope AND (own OR k.learner_id=p_actor)
      AND (p_lesson IS NULL OR s.lesson_id=p_lesson)
      AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
      AND public.course_visible(k.learner_id,c.tutor_id)
    ORDER BY k.requested_at DESC,k.request_id LIMIT 11 OFFSET p_offset) q;
   RETURN jsonb_build_object('items',result-10,'more',jsonb_array_length(result)>10);
 END IF;
 IF p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Note required' USING ERRCODE='22023'; END IF;
 IF p_action='request' THEN
   IF own THEN RAISE EXCEPTION 'Learner only' USING ERRCODE='42501'; END IF;
   SELECT s.* INTO x FROM public.course_live_sessions s JOIN public.meeting_meetings m USING(meeting_id)
    WHERE s.course_id=p_course AND s.scope=p_scope AND s.lesson_id=p_lesson AND m.status='completed'
    AND NOT EXISTS(SELECT 1 FROM public.course_live_attendance a WHERE a.meeting_id=s.meeting_id AND a.learner_id=p_actor);
   IF NOT FOUND THEN RAISE EXCEPTION 'No missed session' USING ERRCODE='P0409'; END IF;
   INSERT INTO public.course_makeups(session_id,course_id,learner_id,scope,reason)
    VALUES(x.session_id,p_course,p_actor,p_scope,btrim(p_note)) ON CONFLICT(session_id,learner_id,scope) DO NOTHING;
   IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM public.course_makeups k WHERE k.session_id=x.session_id
     AND k.learner_id=p_actor AND k.scope=p_scope AND k.reason=btrim(p_note))
   THEN RAISE EXCEPTION 'Request already exists' USING ERRCODE='P0409'; END IF;
   RETURN jsonb_build_object('saved',true);
 END IF;
 IF NOT own THEN RAISE EXCEPTION 'Owner only' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.course_makeups WHERE request_id=p_request AND course_id=p_course AND scope=p_scope FOR UPDATE;
 IF NOT FOUND OR NOT public.course_visible(r.learner_id,c.tutor_id) THEN RAISE EXCEPTION 'Request missing' USING ERRCODE='P0404'; END IF;
 PERFORM public.course_require_reader(r.learner_id,p_scope);
 IF r.version IS DISTINCT FROM p_version OR r.state IN ('completed','declined') THEN RAISE EXCEPTION 'Request changed' USING ERRCODE='P0409'; END IF;
 IF p_action='schedule' THEN
   IF p_start IS NULL OR NOT isfinite(p_start) OR p_start<=clock_timestamp() OR p_start>clock_timestamp()+interval '365 days'
      OR p_minutes IS NULL OR p_minutes NOT BETWEEN 15 AND 120 THEN RAISE EXCEPTION 'Invalid schedule' USING ERRCODE='22023'; END IF;
   -- Serialize scheduling by instructor and check all their course makeups.
   PERFORM public.meeting_lock_schedules(ARRAY[p_actor,r.learner_id]);
   IF EXISTS(SELECT 1 FROM public.course_makeups other JOIN public.learning_courses cc ON cc.course_id=other.course_id
    WHERE other.request_id<>r.request_id AND other.state='scheduled' AND (cc.tutor_id=p_actor OR other.learner_id=r.learner_id)
      AND other.starts_at<p_start+make_interval(mins=>p_minutes) AND other.starts_at+make_interval(mins=>other.minutes)>p_start)
   OR public.meeting_schedule_conflicts(p_actor,p_start,p_start+make_interval(mins=>p_minutes))
   OR public.meeting_schedule_conflicts(r.learner_id,p_start,p_start+make_interval(mins=>p_minutes))
   THEN RAISE EXCEPTION 'Schedule conflict' USING ERRCODE='P0410'; END IF;
   UPDATE public.course_makeups SET state='scheduled',starts_at=p_start,minutes=p_minutes,
     instructor_note=btrim(p_note),reviewed_by=p_actor,version=gen_random_uuid(),updated_at=clock_timestamp() WHERE request_id=r.request_id;
 ELSIF p_action='complete' THEN
   IF r.state<>'scheduled' OR r.starts_at+make_interval(mins=>r.minutes)>clock_timestamp()
   THEN RAISE EXCEPTION 'Session not finished' USING ERRCODE='P0409'; END IF;
   UPDATE public.course_makeups SET state='completed',instructor_note=btrim(p_note),reviewed_by=p_actor,
     version=gen_random_uuid(),updated_at=clock_timestamp() WHERE request_id=r.request_id;
 ELSIF p_action='decline' THEN
   UPDATE public.course_makeups SET state='declined',instructor_note=btrim(p_note),reviewed_by=p_actor,
     version=gen_random_uuid(),updated_at=clock_timestamp() WHERE request_id=r.request_id;
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('saved',true);
END;
$$;

CREATE OR REPLACE FUNCTION public.course_work(p_actor bigint,p_course uuid,p_scope text,p_action text,p_activity uuid,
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
      'state',s.state,'canResubmit',s.state='graded' AND b.lesson_id IS NOT NULL AND s.marks*100<c.manual_pass_percent*b.points,'feedback',s.feedback,'marks',s.marks,'points',b.points,'submittedAt',s.submitted_at) item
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
   IF FOUND AND w.state<>'revise' AND NOT (w.state='graded' AND w.marks*100<c.manual_pass_percent*a.points) THEN RAISE EXCEPTION 'Already submitted' USING ERRCODE='P0409'; END IF;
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
CREATE OR REPLACE FUNCTION public.course_complete_lesson(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; summary jsonb; pending jsonb; cert uuid;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true);
 IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Preview only' USING ERRCODE='42501'; END IF;
 PERFORM public.course_assert_lesson(p_course,p_lesson);
 PERFORM 1 FROM public.course_enrolments WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Enrolment required' USING ERRCODE='42501'; END IF;
 SELECT jsonb_agg(jsonb_build_object('kind',a.kind,'title',a.title,'activityId',a.activity_id,'passPercent',coalesce(a.pass_percent,c.manual_pass_percent)) ORDER BY a.kind) INTO pending
 FROM public.course_activities a WHERE a.lesson_id=p_lesson AND a.course_id=p_course AND
 CASE WHEN a.kind='quiz' THEN NOT EXISTS(
  SELECT 1 FROM public.course_quiz_attempts q WHERE q.activity_id=a.activity_id AND q.learner_id=p_actor
   AND q.scope=p_scope AND q.score*100>=a.pass_percent*a.points)
 ELSE NOT EXISTS(
  SELECT 1 FROM public.course_submissions s WHERE s.activity_id=a.activity_id AND s.learner_id=p_actor
   AND s.scope=p_scope AND s.course_id=p_course AND s.state='graded' AND s.marks*100>=c.manual_pass_percent*a.points) END;
 IF EXISTS(SELECT 1 FROM public.course_live_sessions x LEFT JOIN public.meeting_meetings m USING(meeting_id)
     WHERE x.lesson_id=p_lesson AND NOT EXISTS(SELECT 1 FROM public.course_makeups k WHERE k.session_id=x.session_id AND k.course_id=p_course AND k.scope=p_scope AND k.learner_id=p_actor AND k.state='completed') AND (m.status IS DISTINCT FROM 'completed' OR NOT EXISTS(
       SELECT 1 FROM public.course_live_attendance a WHERE a.meeting_id=x.meeting_id AND a.learner_id=p_actor))) THEN
   pending:=coalesce(pending,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('kind','live','title','Attend the live session or complete an instructor-approved make-up session.'));
 END IF;
 IF pending IS NOT NULL THEN RETURN jsonb_build_object('pending',pending); END IF;
 INSERT INTO public.course_lesson_progress(course_id,learner_id,scope,lesson_id,activities)
 VALUES(p_course,p_actor,p_scope,p_lesson,public.course_task_versions(p_lesson))
 ON CONFLICT(course_id,learner_id,scope,lesson_id) DO UPDATE SET
  activities=excluded.activities,completed_at=excluded.completed_at
 WHERE course_lesson_progress.activities<>excluded.activities;
 summary:=public.course_progress_summary(p_course,p_actor,p_scope);
 IF (summary->>'total')::integer>0 AND (summary->>'done')::integer=(summary->>'total')::integer THEN
   INSERT INTO public.course_certificates(course_id,learner_id,scope,learner_name,course_title)
    SELECT p_course,p_actor,p_scope,full_name,c.title FROM public.users WHERE id=p_actor
    ON CONFLICT(course_id,learner_id,scope) DO NOTHING;
   SELECT certificate_id INTO cert FROM public.course_certificates WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope;
 END IF;
 RETURN jsonb_build_object('progress',summary||jsonb_build_object('awarded',cert IS NOT NULL),'certificateId',cert);
END;
$$;

CREATE OR REPLACE FUNCTION public.course_card(c public.learning_courses,p_actor bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('courseId',(c).course_id,'title',(c).title,'description',(c).description,
    'manualPassPercent',(c).manual_pass_percent,'subject',(c).subject,'level',(c).level,'format',(c).format,'publishedAt',(c).published_at,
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


CREATE OR REPLACE FUNCTION public.course_live_agenda(p_course uuid,p_user bigint,p_scope text,p_owner boolean,p_member boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('lessonId',s.lesson_id,'title',l.title,'startsAt',s.starts_at,
   'minutes',s.minutes,'status',coalesce(m.status,'draft'))
   || CASE WHEN p_member OR p_owner THEN jsonb_build_object('meetingId',m.meeting_id,
      'makeupState',(SELECT k.state FROM public.course_makeups k WHERE k.session_id=s.session_id AND k.course_id=p_course AND k.scope=p_scope AND k.learner_id=p_user),
      'attended',EXISTS(SELECT 1 FROM public.course_live_attendance a WHERE a.meeting_id=m.meeting_id AND a.learner_id=p_user))
      ELSE '{}'::jsonb END
   || CASE WHEN p_owner AND m.meeting_id IS NOT NULL THEN jsonb_build_object('roster',coalesce((
      SELECT jsonb_agg(jsonb_build_object('name',u.full_name,'joinedAt',a.joined_at) ORDER BY u.full_name,u.id)
      FROM public.course_enrolments e JOIN public.users u ON u.id=e.learner_id
      LEFT JOIN public.course_live_attendance a ON a.meeting_id=m.meeting_id AND a.learner_id=u.id
      WHERE e.course_id=p_course AND e.scope=p_scope AND public.course_visible(u.id,p_user) AND public.meeting_is_eligible_user(u.id)
   ),'[]'::jsonb)) ELSE '{}'::jsonb END ORDER BY s.starts_at),'[]'::jsonb)
 FROM public.course_live_sessions s JOIN public.course_lessons l USING(lesson_id)
 LEFT JOIN public.meeting_meetings m ON m.meeting_id=s.meeting_id
 WHERE s.course_id=p_course AND s.scope=p_scope
$$;


REVOKE ALL ON FUNCTION public.course_grade_items(uuid,bigint,text,integer),
 public.course_gradebook(bigint,uuid,text,integer),public.course_completion_policy(bigint,uuid,text,integer),
 public.course_makeup(bigint,uuid,text,text,uuid,uuid,uuid,text,timestamptz,integer,integer)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_gradebook(bigint,uuid,text,integer),
 public.course_completion_policy(bigint,uuid,text,integer),
 public.course_makeup(bigint,uuid,text,text,uuid,uuid,uuid,text,timestamptz,integer,integer) TO tulinkup_backend;
COMMIT;

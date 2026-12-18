BEGIN;
SET LOCAL lock_timeout='5s';

-- Course-only conversations, deliberately separate from the public community.
CREATE TABLE public.course_discussion_threads(
 thread_id uuid PRIMARY KEY,
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 lesson_id uuid REFERENCES public.course_lessons(lesson_id) ON DELETE SET NULL,
 lesson_title text,
 author_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 pinned boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 removed_at timestamptz,
 CHECK(lesson_id IS NULL OR lesson_title IS NOT NULL)
);
CREATE TABLE public.course_discussion_replies(
 reply_id uuid PRIMARY KEY,
 thread_id uuid NOT NULL REFERENCES public.course_discussion_threads(thread_id) ON DELETE CASCADE,
 author_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 accepted boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 removed_at timestamptz,
 CHECK(NOT accepted OR removed_at IS NULL)
);
CREATE INDEX course_discussion_threads_board ON public.course_discussion_threads(course_id,scope,pinned DESC,created_at DESC,thread_id)
 WHERE removed_at IS NULL;
CREATE INDEX course_discussion_threads_lesson ON public.course_discussion_threads(course_id,scope,lesson_id,pinned DESC,created_at DESC,thread_id)
 WHERE removed_at IS NULL;
CREATE INDEX course_discussion_threads_quota ON public.course_discussion_threads(author_id,scope,created_at DESC);
CREATE INDEX course_discussion_replies_thread ON public.course_discussion_replies(thread_id,accepted DESC,created_at,reply_id)
 WHERE removed_at IS NULL;
CREATE INDEX course_discussion_replies_quota ON public.course_discussion_replies(author_id,created_at DESC);
CREATE UNIQUE INDEX course_discussion_one_answer ON public.course_discussion_replies(thread_id) WHERE accepted;
ALTER TABLE public.course_discussion_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_discussion_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_discussion_threads,public.course_discussion_replies FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Existing course visibility plus the community's two-way user block rule.
-- Do not expose counts, accepted markers, names or content for invisible authors.
CREATE FUNCTION public.course_discussion_visible(p_viewer bigint,p_author bigint,p_course uuid,p_scope text,p_tutor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_author AND u.account_status='active'
  AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
  AND (u.id=p_tutor OR EXISTS(SELECT 1 FROM public.course_enrolments e
    WHERE e.course_id=p_course AND e.scope=p_scope AND e.learner_id=u.id))
  AND public.course_visible(u.id,p_tutor))
 AND NOT EXISTS(SELECT 1 FROM public.user_blocks b WHERE
  (b.blocker_id=p_viewer AND b.blocked_id=p_author) OR (b.blocker_id=p_author AND b.blocked_id=p_viewer))
$$;

CREATE FUNCTION public.course_discussion(p_actor bigint,p_course uuid,p_scope text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; th public.course_discussion_threads%ROWTYPE; rp public.course_discussion_replies%ROWTYPE;
 own boolean; items jsonb; info jsonb; tid uuid; rid uuid; lid uuid; subject text; body_text text; lesson_name text;
 mode text; page integer; flag boolean;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true); own:=c.tutor_id=p_actor;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid discussion request' USING ERRCODE='22023'; END IF;
 IF p_action IN ('list','detail') THEN
  IF jsonb_typeof(p_data->'offset') IS DISTINCT FROM 'number' OR (p_data->>'offset') !~ '^[0-9]{1,6}$'
  THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  page:=(p_data->>'offset')::integer;
  IF page>100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_action='list' THEN
  mode:=p_data->>'filter'; lid:=(p_data->>'lessonId')::uuid;
  IF mode IS NULL OR mode NOT IN ('all','general','lesson') OR (mode='lesson')<>(lid IS NOT NULL)
   THEN RAISE EXCEPTION 'Invalid filter' USING ERRCODE='22023'; END IF;
  IF lid IS NOT NULL THEN PERFORM public.course_assert_lesson(p_course,lid); END IF;
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.pinned DESC,q.created_at DESC,q.thread_id),'[]'::jsonb) INTO items FROM (
   SELECT d.thread_id,d.pinned,d.created_at,jsonb_build_object('id',d.thread_id,'title',d.title,'preview',left(d.body,240),
    'lessonId',d.lesson_id,'lessonTitle',coalesce(l.title,d.lesson_title),'formerLesson',d.lesson_id IS NULL AND d.lesson_title IS NOT NULL,
    'author',u.full_name,'instructor',d.author_id=c.tutor_id,'pinned',d.pinned,'createdAt',d.created_at,
    'replyCount',r.n,'resolved',r.resolved) item
   FROM public.course_discussion_threads d JOIN public.users u ON u.id=d.author_id
   LEFT JOIN public.course_lessons l ON l.lesson_id=d.lesson_id
   CROSS JOIN LATERAL (SELECT count(*) n,coalesce(bool_or(x.accepted),false) resolved
    FROM public.course_discussion_replies x WHERE x.thread_id=d.thread_id AND x.removed_at IS NULL
    AND public.course_discussion_visible(p_actor,x.author_id,p_course,p_scope,c.tutor_id)) r
   WHERE d.course_id=p_course AND d.scope=p_scope AND d.removed_at IS NULL
    AND (mode='all' OR (mode='general' AND d.lesson_id IS NULL) OR (mode='lesson' AND d.lesson_id=lid))
    AND public.course_discussion_visible(p_actor,d.author_id,p_course,p_scope,c.tutor_id)
   ORDER BY d.pinned DESC,d.created_at DESC,d.thread_id LIMIT 11 OFFSET page
  ) q;
  RETURN jsonb_build_object('threads',items-10,'more',jsonb_array_length(items)>10);
 END IF;
 tid:=(p_data->>'threadId')::uuid;
 IF tid IS NULL THEN RAISE EXCEPTION 'Discussion required' USING ERRCODE='22023'; END IF;

 IF p_action='create' THEN
  lid:=(p_data->>'lessonId')::uuid;
  subject:=btrim(p_data->>'title'); body_text:=btrim(p_data->>'body');
  IF subject IS NULL OR length(subject) NOT BETWEEN 1 AND 150 OR body_text IS NULL OR length(body_text) NOT BETWEEN 1 AND 4000
   THEN RAISE EXCEPTION 'Invalid discussion' USING ERRCODE='22023'; END IF;
  IF lid IS NOT NULL THEN
   PERFORM public.course_assert_lesson(p_course,lid);
   SELECT title INTO lesson_name FROM public.course_lessons WHERE lesson_id=lid;
  END IF;
  -- Idempotent create and a database quota across requests/instances.
  PERFORM pg_advisory_xact_lock(hashtextextended('course-discussion-author:'||p_actor,0));
  SELECT * INTO th FROM public.course_discussion_threads WHERE thread_id=tid;
  IF FOUND THEN
   IF (th.course_id,th.scope,th.author_id,th.lesson_id,th.title,th.body) IS DISTINCT FROM (p_course,p_scope,p_actor,lid,subject,body_text)
    OR th.removed_at IS NOT NULL THEN RAISE EXCEPTION 'Changed request' USING ERRCODE='P0409'; END IF;
   RETURN jsonb_build_object('saved',true,'threadId',tid);
  END IF;
  IF (SELECT count(*) FROM public.course_discussion_threads WHERE author_id=p_actor AND scope=p_scope
    AND created_at>clock_timestamp()-interval '24 hours')>=20
   THEN RAISE EXCEPTION 'Discussion limit reached' USING ERRCODE='P0429'; END IF;
  INSERT INTO public.course_discussion_threads(thread_id,course_id,scope,lesson_id,lesson_title,author_id,title,body)
   VALUES(tid,p_course,p_scope,lid,lesson_name,p_actor,subject,body_text);
  RETURN jsonb_build_object('saved',true,'threadId',tid);
 END IF;

 -- Lock thread only for writes; all mutation decisions are scoped and serialized.
 IF p_action='detail' THEN
  SELECT * INTO th FROM public.course_discussion_threads WHERE thread_id=tid AND course_id=p_course AND scope=p_scope AND removed_at IS NULL;
 ELSE
  SELECT * INTO th FROM public.course_discussion_threads WHERE thread_id=tid AND course_id=p_course AND scope=p_scope AND removed_at IS NULL FOR UPDATE;
 END IF;
 IF NOT FOUND OR NOT public.course_discussion_visible(p_actor,th.author_id,p_course,p_scope,c.tutor_id)
  THEN RAISE EXCEPTION 'Discussion unavailable' USING ERRCODE='P0404'; END IF;

 IF p_action='detail' THEN
  SELECT jsonb_build_object('id',th.thread_id,'title',th.title,'body',th.body,'author',u.full_name,
   'lessonId',th.lesson_id,'lessonTitle',coalesce(l.title,th.lesson_title),'formerLesson',th.lesson_id IS NULL AND th.lesson_title IS NOT NULL,
   'instructor',th.author_id=c.tutor_id,'pinned',th.pinned,'createdAt',th.created_at,
   'canRemove',own OR th.author_id=p_actor,'canPin',own,'canAccept',own OR th.author_id=p_actor) INTO info
   FROM public.users u LEFT JOIN public.course_lessons l ON l.lesson_id=th.lesson_id WHERE u.id=th.author_id;
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.accepted DESC,q.created_at,q.reply_id),'[]'::jsonb) INTO items FROM (
   SELECT r.reply_id,r.accepted,r.created_at,jsonb_build_object('id',r.reply_id,'body',r.body,'author',u.full_name,
    'instructor',r.author_id=c.tutor_id,'accepted',r.accepted,'createdAt',r.created_at,'canRemove',own OR r.author_id=p_actor) item
   FROM public.course_discussion_replies r JOIN public.users u ON u.id=r.author_id
   WHERE r.thread_id=tid AND r.removed_at IS NULL AND public.course_discussion_visible(p_actor,r.author_id,p_course,p_scope,c.tutor_id)
   ORDER BY r.accepted DESC,r.created_at,r.reply_id LIMIT 26 OFFSET page
  ) q;
  RETURN jsonb_build_object('thread',info,'replies',items-25,'more',jsonb_array_length(items)>25);
 END IF;

 IF p_action='pin' THEN
  IF NOT own THEN RAISE EXCEPTION 'Instructor only' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_data->'pinned') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid pin' USING ERRCODE='22023'; END IF;
  flag:=(p_data->>'pinned')::boolean;
  PERFORM pg_advisory_xact_lock(hashtextextended('course-discussion-pins:'||p_course,0));
  IF flag AND NOT th.pinned AND (SELECT count(*) FROM public.course_discussion_threads
   WHERE course_id=p_course AND scope=p_scope AND pinned AND removed_at IS NULL)>=10
   THEN RAISE EXCEPTION 'Pinned discussion limit reached' USING ERRCODE='P0429'; END IF;
  UPDATE public.course_discussion_threads SET pinned=flag WHERE thread_id=tid;
  RETURN jsonb_build_object('saved',true);
 ELSIF p_action='remove_thread' THEN
  IF NOT own AND th.author_id<>p_actor THEN RAISE EXCEPTION 'Author or instructor only' USING ERRCODE='42501'; END IF;
  UPDATE public.course_discussion_threads SET pinned=false,removed_at=clock_timestamp() WHERE thread_id=tid;
  RETURN jsonb_build_object('saved',true);
 END IF;

 rid:=(p_data->>'replyId')::uuid;
 IF rid IS NULL THEN RAISE EXCEPTION 'Reply required' USING ERRCODE='22023'; END IF;
 IF p_action='reply' THEN
  body_text:=btrim(p_data->>'body');
  IF body_text IS NULL OR length(body_text) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid reply' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('course-discussion-author:'||p_actor,0));
  SELECT * INTO rp FROM public.course_discussion_replies WHERE reply_id=rid;
  IF FOUND THEN
   IF (rp.thread_id,rp.author_id,rp.body) IS DISTINCT FROM (tid,p_actor,body_text) OR rp.removed_at IS NOT NULL
    THEN RAISE EXCEPTION 'Changed request' USING ERRCODE='P0409'; END IF;
   RETURN jsonb_build_object('saved',true);
  END IF;
  IF (SELECT count(*) FROM public.course_discussion_replies r JOIN public.course_discussion_threads d USING(thread_id)
    WHERE r.author_id=p_actor AND d.scope=p_scope AND r.created_at>clock_timestamp()-interval '24 hours')>=100
   THEN RAISE EXCEPTION 'Reply limit reached' USING ERRCODE='P0429'; END IF;
  INSERT INTO public.course_discussion_replies(reply_id,thread_id,author_id,body) VALUES(rid,tid,p_actor,body_text);
  RETURN jsonb_build_object('saved',true);
 END IF;
 SELECT * INTO rp FROM public.course_discussion_replies WHERE reply_id=rid AND thread_id=tid AND removed_at IS NULL FOR UPDATE;
 IF NOT FOUND OR NOT public.course_discussion_visible(p_actor,rp.author_id,p_course,p_scope,c.tutor_id)
  THEN RAISE EXCEPTION 'Reply unavailable' USING ERRCODE='P0404'; END IF;
 IF p_action='accept' THEN
  IF NOT own AND th.author_id<>p_actor THEN RAISE EXCEPTION 'Author or instructor only' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_data->'accepted') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
  flag:=(p_data->>'accepted')::boolean;
  IF flag THEN
   UPDATE public.course_discussion_replies SET accepted=false WHERE thread_id=tid AND accepted AND reply_id<>rid;
  END IF;
  UPDATE public.course_discussion_replies SET accepted=flag WHERE reply_id=rid;
 ELSIF p_action='remove_reply' THEN
  IF NOT own AND rp.author_id<>p_actor THEN RAISE EXCEPTION 'Author or instructor only' USING ERRCODE='42501'; END IF;
  UPDATE public.course_discussion_replies SET accepted=false,removed_at=clock_timestamp() WHERE reply_id=rid;
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('saved',true);
END;
$$;

REVOKE ALL ON FUNCTION public.course_discussion_visible(bigint,bigint,uuid,text,bigint),public.course_discussion(bigint,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_discussion(bigint,uuid,text,text,jsonb) TO tulinkup_backend;
COMMIT;

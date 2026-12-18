BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.course_moderation(
 course_id uuid PRIMARY KEY REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 state text NOT NULL CHECK(state IN ('pending','approved','rejected','suspended','unpublished')),
 fingerprint text CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=2000),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX course_moderation_queue ON public.course_moderation(scope,state,updated_at DESC);
CREATE TABLE public.course_reports(
 report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 reporter_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
 reason text NOT NULL CHECK(reason IN ('inappropriate_content','misleading','harassment','copyright','safety','other')),
 detail text NOT NULL CHECK(length(detail) BETWEEN 1 AND 2000),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','resolved','dismissed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision_note text CHECK(length(decision_note)<=2000),
 decided_at timestamptz
);
CREATE UNIQUE INDEX course_one_open_report ON public.course_reports(course_id,scope,reporter_id) WHERE state='pending';
CREATE INDEX course_reports_queue ON public.course_reports(scope,state,course_id,created_at DESC);
CREATE INDEX course_reports_quota ON public.course_reports(reporter_id,created_at DESC);
CREATE TABLE public.course_moderation_events(
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL,
 actor_id bigint REFERENCES public.users(id) ON DELETE SET NULL,
 action text NOT NULL CHECK(action IN ('submit','approve','reject','suspend','unpublish','restore','resolve','dismiss','owner_unpublish')),
 note text NOT NULL CHECK(length(note)<=2000),
 report_id uuid REFERENCES public.course_reports(report_id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX course_moderation_events_course ON public.course_moderation_events(course_id,scope,created_at DESC);
ALTER TABLE public.course_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_moderation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_moderation,public.course_reports,public.course_moderation_events FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- The existing content revision covers modules, lessons, activities, links and scheduled dates.
-- Include mutable non-revisioned materials, captions, completion policy and marketplace settings.
CREATE FUNCTION public.course_review_fingerprint(c public.learning_courses,p_scope text)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('revision',(c).revision,'contentRevision',(c).content_revision,'manualPass',(c).manual_pass_percent,
  'settings',(SELECT to_jsonb(s) FROM public.course_marketplace_settings s WHERE s.course_id=(c).course_id AND s.scope=p_scope),
  'media',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.media_id,'lesson',a.lesson_id,'kind',a.kind,'title',a.title,'state',a.state,'asset',a.asset_id,'playback',a.playback_id,'object',a.object_key,'duration',a.duration_seconds,
    'captions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.language,t.kind) FROM public.course_video_captions t WHERE t.media_id=a.media_id)) ORDER BY a.media_id),'[]'::jsonb)
    FROM public.course_media a JOIN public.course_lessons l USING(lesson_id) JOIN public.course_modules m USING(module_id)
    WHERE m.course_id=(c).course_id AND a.scope=p_scope AND a.state<>'deleted'))::text,'UTF8')),'hex')
$$;

CREATE FUNCTION public.course_owner_moderation(p_actor bigint,p_course uuid,p_scope text,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; m public.course_moderation%ROWTYPE; fp text; state_name text;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope); PERFORM public.course_require_manager(p_actor);
 SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor
 AND (status='draft' OR (status='published' AND publication_scope=p_scope)) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Course unavailable' USING ERRCODE='P0404'; END IF;
 SELECT * INTO m FROM public.course_moderation WHERE course_id=p_course;
 IF FOUND AND m.scope<>p_scope THEN RAISE EXCEPTION 'Scope mismatch' USING ERRCODE='P0404'; END IF;
 fp:=public.course_review_fingerprint(c,p_scope);
 IF p_action='submit' THEN
  IF c.status<>'draft' OR m.state='suspended' THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0409'; END IF;
  IF EXISTS(SELECT 1 FROM public.course_media a JOIN public.course_lessons l USING(lesson_id) JOIN public.course_modules x USING(module_id)
    WHERE x.course_id=p_course AND a.state<>'deleted' AND (a.state<>'ready' OR a.scope<>p_scope)) THEN RAISE EXCEPTION 'Finish uploads' USING ERRCODE='P0422'; END IF;
  IF m.state IN ('pending','approved') AND m.fingerprint=fp THEN RETURN jsonb_build_object('state',m.state,'note',m.note); END IF;
  INSERT INTO public.course_moderation AS x(course_id,scope,state,fingerprint) VALUES(p_course,p_scope,'pending',fp)
   ON CONFLICT(course_id) DO UPDATE SET state='pending',fingerprint=fp,note='',updated_at=clock_timestamp();
  INSERT INTO public.course_moderation_events(course_id,scope,actor_id,action,note) VALUES(p_course,p_scope,p_actor,'submit','');
  RETURN jsonb_build_object('state','pending','note','');
 ELSIF p_action<>'status' THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 state_name:=CASE WHEN c.status='published' THEN 'published' WHEN m.state IN ('pending','approved') AND m.fingerprint IS DISTINCT FROM fp THEN 'changes_required' ELSE coalesce(m.state,'not_submitted') END;
 RETURN jsonb_build_object('state',state_name,'note',coalesce(m.note,''));
END;
$$;

CREATE FUNCTION public.course_report(p_actor bigint,p_course uuid,p_scope text,p_reason text,p_detail text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,false);
 IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Owner cannot report own course' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR p_reason NOT IN ('inappropriate_content','misleading','harassment','copyright','safety','other') OR p_detail IS NULL OR length(btrim(p_detail)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Invalid report' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('course-report:'||p_actor,0));
 IF EXISTS(SELECT 1 FROM public.course_reports WHERE course_id=p_course AND scope=p_scope AND reporter_id=p_actor AND state='pending') THEN RETURN jsonb_build_object('reported',true); END IF;
 IF (SELECT count(*) FROM public.course_reports WHERE reporter_id=p_actor AND created_at>clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION 'Report limit' USING ERRCODE='P0429'; END IF;
 INSERT INTO public.course_reports(course_id,scope,reporter_id,reason,detail) VALUES(p_course,p_scope,p_actor,p_reason,btrim(p_detail));
 RETURN jsonb_build_object('reported',true);
END;
$$;

CREATE FUNCTION public.course_analytics(p_actor bigint,p_course uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; result jsonb;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope); PERFORM public.course_require_manager(p_actor);
 SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor AND (status='draft' OR (status='published' AND publication_scope=p_scope)) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Course unavailable' USING ERRCODE='P0404'; END IF;
 WITH members AS MATERIALIZED (
  SELECT e.* FROM public.course_enrolments e JOIN public.users u ON u.id=e.learner_id
   WHERE e.course_id=p_course AND e.scope=p_scope AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
   AND public.course_visible(e.learner_id,c.tutor_id)
 ), progress AS MATERIALIZED (
  SELECT e.learner_id,public.course_progress_summary(p_course,e.learner_id,p_scope) p FROM members e
 ), grades AS MATERIALIZED (
  SELECT g FROM members e CROSS JOIN LATERAL jsonb_array_elements(public.course_grade_items(p_course,e.learner_id,p_scope,c.manual_pass_percent)) g
 ), active AS (
  SELECT learner_id FROM members WHERE last_opened_at>=clock_timestamp()-interval '30 days'
  UNION SELECT v.learner_id FROM public.course_video_progress v JOIN members e USING(learner_id)
   WHERE v.course_id=p_course AND v.scope=p_scope AND v.updated_at>=clock_timestamp()-interval '30 days'
  UNION SELECT x.learner_id FROM public.course_lesson_progress x JOIN members e USING(learner_id)
   WHERE x.course_id=p_course AND x.scope=p_scope AND x.completed_at>=clock_timestamp()-interval '30 days'
 ), videos AS (
  SELECT v.* FROM public.course_video_progress v JOIN members e USING(learner_id) JOIN public.course_media a USING(media_id)
  WHERE v.course_id=p_course AND v.scope=p_scope AND a.state='ready'
 )
 SELECT jsonb_build_object(
  'enrolled',(SELECT count(*) FROM members),'new30',(SELECT count(*) FROM members WHERE enrolled_at>=clock_timestamp()-interval '30 days'),
  'active30',(SELECT count(*) FROM active),'completed',(SELECT count(*) FROM progress WHERE (p->>'percent')::integer=100 AND (p->>'awarded')::boolean),
  'averageProgress',(SELECT round(avg((p->>'percent')::numeric),1) FROM progress),
  'graded',(SELECT count(*) FROM grades WHERE g->>'marks' IS NOT NULL),'passed',(SELECT count(*) FROM grades WHERE g->>'state'='passed'),
  'failed',(SELECT count(*) FROM grades WHERE g->>'state'='not_passed'),'ungraded',(SELECT count(*) FROM grades WHERE g->>'marks' IS NULL),
  'averageGrade',(SELECT round(avg(100*(g->>'marks')::numeric/nullif((g->>'points')::numeric,0)),1) FROM grades),
  'videoLearners',(SELECT count(DISTINCT learner_id) FROM videos WHERE watched<>'{}'::int4multirange),
  'watchedMinutes',(SELECT round(coalesce(sum(upper(r)-lower(r)),0)/60.0,1) FROM videos CROSS JOIN LATERAL unnest(watched) r),
  'threads',(SELECT count(*) FROM public.course_discussion_threads d JOIN members e ON e.learner_id=d.author_id WHERE d.course_id=p_course AND d.scope=p_scope AND d.removed_at IS NULL),
  'replies',(SELECT count(*) FROM public.course_discussion_replies r JOIN public.course_discussion_threads d USING(thread_id) JOIN members e ON e.learner_id=r.author_id
     WHERE d.course_id=p_course AND d.scope=p_scope AND d.removed_at IS NULL AND r.removed_at IS NULL AND public.course_discussion_visible(p_actor,d.author_id,p_course,p_scope,c.tutor_id)),
  'assessmentCount',(SELECT count(DISTINCT g->>'activityId') FROM grades),
  'assessmentStats',(SELECT coalesce(jsonb_agg(q.item ORDER BY q.title,q.id),'[]'::jsonb) FROM (
   SELECT g->>'activityId' id,g->>'title' title,jsonb_build_object('activityId',g->>'activityId','title',g->>'title','kind',g->>'kind',
     'graded',count(*) FILTER(WHERE g->>'marks' IS NOT NULL),'passed',count(*) FILTER(WHERE g->>'state'='passed'),
     'average',round(avg(100*(g->>'marks')::numeric/nullif((g->>'points')::numeric,0)),1)) item
   FROM grades GROUP BY g->>'activityId',g->>'title',g->>'kind' ORDER BY g->>'title',g->>'activityId' LIMIT 50) q)
 ) INTO result;
 RETURN result;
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
  IF EXISTS(SELECT 1 FROM public.course_moderation WHERE course_id=p_course AND scope<>p_scope) THEN RAISE EXCEPTION 'Review scope mismatch' USING ERRCODE='P0409'; END IF;
  IF p_publish THEN
    IF NOT EXISTS(SELECT 1 FROM public.course_moderation WHERE course_id=p_course AND scope=p_scope AND state='approved' AND fingerprint=public.course_review_fingerprint(c,p_scope))
    THEN RAISE EXCEPTION 'Course needs approval' USING ERRCODE='P0415'; END IF;
    IF (c.format='self_paced' AND EXISTS(SELECT 1 FROM public.course_live_sessions WHERE course_id=p_course))
       OR (c.format<>'self_paced' AND NOT EXISTS(SELECT 1 FROM public.course_live_sessions WHERE course_id=p_course AND scope=p_scope))
       OR (c.format='hybrid' AND NOT EXISTS(SELECT 1 FROM public.course_media a JOIN public.course_lessons l USING(lesson_id)
          JOIN public.course_modules m USING(module_id) WHERE m.course_id=p_course AND a.scope=p_scope AND a.state='ready' AND a.kind='video'))
    THEN RAISE EXCEPTION 'Check course format' USING ERRCODE='P0413'; END IF;
    IF c.description !~ '[^[:space:]]' OR NOT EXISTS(
      SELECT 1 FROM public.course_modules WHERE course_id=p_course)
      OR EXISTS(SELECT 1 FROM public.course_modules m WHERE m.course_id=p_course AND NOT EXISTS(
        SELECT 1 FROM public.course_lessons l WHERE l.module_id=m.module_id))
      OR EXISTS(SELECT 1 FROM public.course_lessons l JOIN public.course_modules m USING(module_id)
        WHERE m.course_id=p_course AND NOT EXISTS(SELECT 1 FROM public.course_live_sessions s WHERE s.lesson_id=l.lesson_id AND s.scope=p_scope) AND l.body !~ '[^[:space:]]'
        AND NOT EXISTS(SELECT 1 FROM public.course_activities x WHERE x.lesson_id=l.lesson_id)
        AND NOT EXISTS(
          SELECT 1 FROM public.course_media a WHERE a.lesson_id=l.lesson_id AND a.scope=p_scope AND a.state='ready'))
      OR EXISTS(SELECT 1 FROM public.course_media a JOIN public.course_lessons l USING(lesson_id)
        JOIN public.course_modules m USING(module_id) WHERE m.course_id=p_course AND a.state<>'deleted'
        AND (a.scope<>p_scope OR a.state<>'ready'))
    THEN RAISE EXCEPTION 'Course incomplete' USING ERRCODE='P0422'; END IF;
  END IF;
  IF NOT p_publish AND c.format<>'self_paced' THEN PERFORM public.course_sync_sessions(p_course,p_scope,false); END IF;
  UPDATE public.learning_courses SET status=CASE WHEN p_publish THEN 'published' ELSE 'draft' END,
    publication_scope=CASE WHEN p_publish THEN p_scope END,published_at=CASE WHEN p_publish THEN clock_timestamp() END,
    revision=revision+1,updated_at=clock_timestamp() WHERE course_id=p_course RETURNING * INTO c;
  IF p_publish AND c.format<>'self_paced' THEN PERFORM public.course_sync_sessions(p_course,p_scope,true); END IF;
  IF NOT p_publish THEN
    INSERT INTO public.course_moderation AS m(course_id,scope,state,note) VALUES(p_course,p_scope,'unpublished','')
     ON CONFLICT(course_id) DO UPDATE SET state='unpublished',fingerprint=NULL,note='',updated_at=clock_timestamp();
    INSERT INTO public.course_moderation_events(course_id,scope,actor_id,action,note) VALUES(p_course,p_scope,p_actor,'owner_unpublish','');
  END IF;
  RETURN jsonb_build_object('courseId',c.course_id,'status',c.status,'revision',c.revision);
END;
$$;
CREATE FUNCTION public.course_admin(p_actor bigint,p_scope text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; m public.course_moderation%ROWTYPE; a public.course_media%ROWTYPE;
 cid uuid; lid uuid; mid uuid; rid uuid; fp text; items jsonb; page integer; mode text; note_text text; next_state text; current_state text;
BEGIN
 -- The API also revalidates the administrator's MFA-backed session in the same transaction.
 IF NOT EXISTS(SELECT 1 FROM public.users u JOIN public.admin_access ac ON ac.user_id=u.id WHERE u.id=p_actor AND u.role='admin'
  AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND ac.tier='super_admin')
 THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 200 OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_action IN ('list','detail','reports','history') THEN
  IF jsonb_typeof(p_data->'offset') IS DISTINCT FROM 'number' OR (p_data->>'offset') !~ '^[0-9]{1,6}$' THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  page:=(p_data->>'offset')::integer;
  IF page>100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_action='list' THEN
  mode:=p_data->>'filter';
  IF mode IS NULL OR mode NOT IN ('all','pending','published','reported','suspended') THEN RAISE EXCEPTION 'Invalid filter' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.sort_time DESC,q.course_id),'[]'::jsonb) INTO items FROM (
   SELECT x.course_id,coalesce(s.updated_at,x.updated_at) sort_time,jsonb_build_object('courseId',x.course_id,'title',x.title,'subject',x.subject,'tutor',u.full_name,'status',x.status,
    'state',CASE WHEN x.status='published' THEN 'published' ELSE coalesce(s.state,'unpublished') END,'openReports',r.n) item
   FROM public.learning_courses x JOIN public.users u ON u.id=x.tutor_id LEFT JOIN public.course_moderation s ON s.course_id=x.course_id AND s.scope=p_scope
   CROSS JOIN LATERAL (SELECT count(*) n FROM public.course_reports z WHERE z.course_id=x.course_id AND z.scope=p_scope AND z.state='pending') r
   WHERE (s.course_id IS NOT NULL OR (x.status='published' AND x.publication_scope=p_scope) OR r.n>0)
    AND (mode='all' OR (mode='pending' AND s.state='pending' AND x.status='draft') OR (mode='published' AND x.status='published' AND x.publication_scope=p_scope) OR (mode='reported' AND r.n>0) OR (mode='suspended' AND s.state='suspended'))
   ORDER BY sort_time DESC,x.course_id LIMIT 13 OFFSET page) q;
  RETURN jsonb_build_object('items',items-12,'more',jsonb_array_length(items)>12);
 END IF;
 cid:=(p_data->>'courseId')::uuid;
 SELECT * INTO c FROM public.learning_courses x WHERE x.course_id=cid AND
  ((x.status='published' AND x.publication_scope=p_scope) OR EXISTS(SELECT 1 FROM public.course_moderation z WHERE z.course_id=cid AND z.scope=p_scope)
   OR (x.status<>'published' AND EXISTS(SELECT 1 FROM public.course_reports z WHERE z.course_id=cid AND z.scope=p_scope))) FOR UPDATE;
 IF NOT FOUND OR (c.status='published' AND c.publication_scope<>p_scope) THEN RAISE EXCEPTION 'Course unavailable' USING ERRCODE='P0404'; END IF;
 SELECT * INTO m FROM public.course_moderation WHERE course_id=cid;
 IF FOUND AND m.scope<>p_scope THEN RAISE EXCEPTION 'Scope mismatch' USING ERRCODE='P0404'; END IF;
 current_state:=CASE WHEN c.status='published' THEN 'published' ELSE coalesce(m.state,'unpublished') END;
 IF p_action='detail' THEN
  fp:=public.course_review_fingerprint(c,p_scope);
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.mp,q.lp,q.id),'[]'::jsonb) INTO items FROM (
   SELECT x.position mp,l.position lp,l.lesson_id id,jsonb_build_object('lessonId',l.lesson_id,'module',x.title,'title',l.title) item
   FROM public.course_modules x JOIN public.course_lessons l USING(module_id) WHERE x.course_id=cid ORDER BY x.position,l.position,l.lesson_id LIMIT 21 OFFSET page) q;
  RETURN jsonb_build_object('courseId',cid,'title',c.title,'description',c.description,'subject',c.subject,'format',c.format,'level',c.level,
   'tutor',(SELECT full_name FROM public.users WHERE id=c.tutor_id),'state',current_state,'status',c.status,'note',coalesce(m.note,''),
   'fingerprint',fp,'reviewCurrent',coalesce(m.fingerprint=fp,false),'lessons',items-20,'more',jsonb_array_length(items)>20,
   'manualPassPercent',c.manual_pass_percent,'marketplace',(SELECT jsonb_build_object('thumbnail',s.thumbnail,'previewLessonId',s.preview_lesson_id,'promoMediaId',s.promo_media_id) FROM public.course_marketplace_settings s WHERE s.course_id=cid AND s.scope=p_scope));
 ELSIF p_action='lesson' THEN
  lid:=(p_data->>'lessonId')::uuid; PERFORM public.course_assert_lesson(cid,lid);
  RETURN (SELECT jsonb_build_object('title',l.title,'body',l.body,
   'activities',coalesce((SELECT jsonb_agg(to_jsonb(x) - ARRAY['created_at','retired_at','course_id','lesson_id'] ORDER BY x.kind) FROM public.course_activities x WHERE x.lesson_id=lid AND x.course_id=cid),'[]'::jsonb),
   'links',coalesce((SELECT jsonb_agg(jsonb_build_object('title',x.title,'url',x.url) ORDER BY x.link_id) FROM public.course_lesson_links x WHERE x.lesson_id=lid),'[]'::jsonb),
   'media',coalesce((SELECT jsonb_agg(public.course_media_record(x) ORDER BY x.media_id) FROM public.course_media x WHERE x.lesson_id=lid AND x.scope=p_scope AND x.state<>'deleted'),'[]'::jsonb),
   'sessions',coalesce((SELECT jsonb_agg(jsonb_build_object('startsAt',x.starts_at,'minutes',x.minutes) ORDER BY x.starts_at) FROM public.course_live_sessions x WHERE x.lesson_id=lid AND x.scope=p_scope),'[]'::jsonb))
   FROM public.course_lessons l WHERE l.lesson_id=lid);
 ELSIF p_action='media' THEN
  lid:=(p_data->>'lessonId')::uuid; mid:=(p_data->>'mediaId')::uuid; PERFORM public.course_assert_lesson(cid,lid);
  SELECT * INTO a FROM public.course_media WHERE lesson_id=lid AND media_id=mid AND scope=p_scope AND state='ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'Media unavailable' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('kind',a.kind,'playbackId',a.playback_id,'objectKey',a.object_key);
 ELSIF p_action='reports' THEN
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.created_at DESC,q.report_id),'[]'::jsonb) INTO items FROM (
   SELECT r.created_at,r.report_id,jsonb_build_object('reportId',r.report_id,'reason',r.reason,'detail',r.detail,'state',r.state,'createdAt',r.created_at,'decisionNote',r.decision_note) item
   FROM public.course_reports r WHERE r.course_id=cid AND r.scope=p_scope ORDER BY r.created_at DESC,r.report_id LIMIT 21 OFFSET page) q;
  RETURN jsonb_build_object('items',items-20,'more',jsonb_array_length(items)>20);
 ELSIF p_action='history' THEN
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.created_at DESC,q.event_id),'[]'::jsonb) INTO items FROM (
   SELECT e.created_at,e.event_id,jsonb_build_object('action',e.action,'note',e.note,'at',e.created_at,'actorId',e.actor_id::text) item
   FROM public.course_moderation_events e WHERE e.course_id=cid AND e.scope=p_scope ORDER BY e.created_at DESC,e.event_id LIMIT 21 OFFSET page) q;
  RETURN jsonb_build_object('items',items-20,'more',jsonb_array_length(items)>20);
 END IF;
 note_text:=btrim(p_data->>'note');
 IF note_text IS NULL OR length(note_text) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
 IF p_action IN ('resolve','dismiss') THEN
  rid:=(p_data->>'reportId')::uuid;
  UPDATE public.course_reports SET state=CASE WHEN p_action='resolve' THEN 'resolved' ELSE 'dismissed' END,decision_note=note_text,decided_at=clock_timestamp()
   WHERE report_id=rid AND course_id=cid AND scope=p_scope AND state='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Report changed' USING ERRCODE='P0409'; END IF;
  INSERT INTO public.course_moderation_events(course_id,scope,actor_id,action,note,report_id) VALUES(cid,p_scope,p_actor,p_action,note_text,rid);
  RETURN jsonb_build_object('saved',true);
 END IF;
 fp:=public.course_review_fingerprint(c,p_scope);
 IF p_data->>'expectedState' IS DISTINCT FROM current_state OR p_data->>'fingerprint' IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Course changed' USING ERRCODE='P0409'; END IF;
 IF p_action IN ('approve','reject') THEN
  IF c.status<>'draft' OR m.state IS DISTINCT FROM 'pending' OR m.fingerprint IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Review changed' USING ERRCODE='P0409'; END IF;
  next_state:=CASE WHEN p_action='approve' THEN 'approved' ELSE 'rejected' END;
 ELSIF p_action IN ('suspend','unpublish') THEN
  IF current_state='suspended' OR (p_action='unpublish' AND c.status<>'published') THEN RAISE EXCEPTION 'Course changed' USING ERRCODE='P0409'; END IF;
  IF c.status='published' THEN
   IF c.format<>'self_paced' THEN PERFORM public.course_sync_sessions(cid,p_scope,false); END IF;
   UPDATE public.learning_courses SET status='draft',publication_scope=NULL,published_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE course_id=cid;
  END IF;
  next_state:=CASE WHEN p_action='suspend' THEN 'suspended' ELSE 'unpublished' END;
  fp:=NULL;
 ELSIF p_action='restore' THEN
  IF current_state<>'suspended' THEN RAISE EXCEPTION 'Course not suspended' USING ERRCODE='P0409'; END IF;
  next_state:='unpublished';fp:=NULL;
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 INSERT INTO public.course_moderation AS z(course_id,scope,state,fingerprint,note) VALUES(cid,p_scope,next_state,fp,note_text)
  ON CONFLICT(course_id) DO UPDATE SET state=excluded.state,fingerprint=excluded.fingerprint,note=excluded.note,updated_at=clock_timestamp();
 INSERT INTO public.course_moderation_events(course_id,scope,actor_id,action,note) VALUES(cid,p_scope,p_actor,p_action,note_text);
 RETURN jsonb_build_object('saved',true,'state',next_state);
END;
$$;
REVOKE ALL ON FUNCTION public.course_review_fingerprint(public.learning_courses,text),public.course_owner_moderation(bigint,uuid,text,text),public.course_report(bigint,uuid,text,text,text),public.course_analytics(bigint,uuid,text),public.course_admin(bigint,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_owner_moderation(bigint,uuid,text,text),public.course_report(bigint,uuid,text,text,text),public.course_analytics(bigint,uuid,text),public.course_admin(bigint,text,text,jsonb) TO tulinkup_backend;
COMMIT;

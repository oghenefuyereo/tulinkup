BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.course_marketplace_settings(
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 thumbnail text CHECK(length(thumbnail)<=48000 AND thumbnail ~ '^[A-Za-z0-9+/]+={0,2}$'),
 preview_lesson_id uuid REFERENCES public.course_lessons(lesson_id) ON DELETE SET NULL,
 preview_media_id uuid REFERENCES public.course_media(media_id) ON DELETE SET NULL,
 promo_media_id uuid REFERENCES public.course_media(media_id) ON DELETE SET NULL,
 PRIMARY KEY(course_id,scope)
);
CREATE TABLE public.course_reviews(
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 learner_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 rating integer NOT NULL CHECK(rating BETWEEN 1 AND 5),
 body text NOT NULL CHECK(length(body)<=2000),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(course_id,scope,learner_id)
);
CREATE INDEX course_reviews_recent ON public.course_reviews(course_id,scope,updated_at DESC,learner_id);
CREATE TABLE public.course_wishlists(
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(course_id,scope,user_id)
);
CREATE INDEX course_wishlists_user ON public.course_wishlists(user_id,scope,created_at DESC);
ALTER TABLE public.course_marketplace_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_wishlists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_marketplace_settings,public.course_reviews,public.course_wishlists FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Same eligibility and block rules as private course discussions.
CREATE FUNCTION public.course_review_visible(p_actor bigint,p_author bigint,p_course uuid,p_scope text,p_tutor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT public.course_discussion_visible(p_actor,p_author,p_course,p_scope,p_tutor)
$$;

CREATE FUNCTION public.course_marketplace_card(c public.learning_courses,p_actor bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('thumbnail',s.thumbnail,'rating',r.rating,'reviewCount',r.n,
 'wishlisted',EXISTS(SELECT 1 FROM public.course_wishlists w WHERE w.course_id=(c).course_id AND w.scope=(c).publication_scope AND w.user_id=p_actor),
 'previewLessonId',s.preview_lesson_id,'promoMediaId',(
  SELECT v.media_id FROM public.course_media v JOIN public.course_lessons l USING(lesson_id) JOIN public.course_modules m USING(module_id)
  WHERE v.media_id=s.promo_media_id AND v.scope=(c).publication_scope AND v.kind='video' AND v.state='ready' AND m.course_id=(c).course_id))
 FROM (SELECT 1) dummy LEFT JOIN public.course_marketplace_settings s ON s.course_id=(c).course_id AND s.scope=(c).publication_scope
 CROSS JOIN LATERAL (SELECT round(avg(x.rating),1) rating,count(*) n FROM public.course_reviews x
 WHERE x.course_id=(c).course_id AND x.scope=(c).publication_scope AND public.course_review_visible(p_actor,x.learner_id,(c).course_id,(c).publication_scope,(c).tutor_id)) r
$$;

CREATE FUNCTION public.course_marketplace(p_actor bigint,p_course uuid,p_scope text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; s public.course_marketplace_settings%ROWTYPE;
 lid uuid; mid uuid; a public.course_media%ROWTYPE; items jsonb; page integer; score integer; review_body text; flag boolean;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope);
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_action IN ('settings','thumbnail','preview_set','promo_set') THEN
  c:=public.course_lock_draft(p_actor,p_course);
  IF p_action<>'settings' THEN
   INSERT INTO public.course_marketplace_settings(course_id,scope) VALUES(p_course,p_scope) ON CONFLICT DO NOTHING;
   IF p_action='thumbnail' THEN
    IF p_data->>'thumbnail' IS NOT NULL AND (jsonb_typeof(p_data->'thumbnail')<>'string' OR length(p_data->>'thumbnail')>48000 OR (p_data->>'thumbnail') !~ '^[A-Za-z0-9+/]+={0,2}$') THEN
     RAISE EXCEPTION 'Invalid thumbnail' USING ERRCODE='22023';
    END IF;
    UPDATE public.course_marketplace_settings SET thumbnail=p_data->>'thumbnail' WHERE course_id=p_course AND scope=p_scope;
   ELSIF p_action='preview_set' THEN
    lid:=(p_data->>'lessonId')::uuid; mid:=(p_data->>'mediaId')::uuid;
    IF lid IS NULL AND mid IS NOT NULL THEN RAISE EXCEPTION 'Invalid preview' USING ERRCODE='22023'; END IF;
    IF lid IS NOT NULL THEN PERFORM public.course_assert_lesson(p_course,lid); END IF;
    IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.course_media WHERE media_id=mid AND lesson_id=lid AND scope=p_scope AND state='ready' AND kind='video') THEN RAISE EXCEPTION 'Video unavailable' USING ERRCODE='P0404'; END IF;
    UPDATE public.course_marketplace_settings SET preview_lesson_id=lid,preview_media_id=mid WHERE course_id=p_course AND scope=p_scope;
   ELSE
    mid:=(p_data->>'mediaId')::uuid;
    IF mid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.course_media v JOIN public.course_lessons l USING(lesson_id) JOIN public.course_modules m USING(module_id)
      WHERE v.media_id=mid AND m.course_id=p_course AND v.scope=p_scope AND v.state='ready' AND v.kind='video' AND v.duration_seconds<=300) THEN RAISE EXCEPTION 'Video unavailable' USING ERRCODE='P0404'; END IF;
    UPDATE public.course_marketplace_settings SET promo_media_id=mid WHERE course_id=p_course AND scope=p_scope;
   END IF;
  END IF;
  SELECT * INTO s FROM public.course_marketplace_settings WHERE course_id=p_course AND scope=p_scope;
  RETURN jsonb_build_object('thumbnail',s.thumbnail,'previewLessonId',s.preview_lesson_id,'previewMediaId',s.preview_media_id,'promoMediaId',s.promo_media_id);
 END IF;
 c:=public.course_readable(p_actor,p_course,p_scope,false);
 SELECT * INTO s FROM public.course_marketplace_settings WHERE course_id=p_course AND scope=p_scope;
 IF p_action='preview' THEN
  IF s.preview_lesson_id IS NULL THEN RAISE EXCEPTION 'Preview unavailable' USING ERRCODE='P0404'; END IF;
  PERFORM public.course_assert_lesson(p_course,s.preview_lesson_id);
  RETURN (SELECT jsonb_build_object('lessonId',l.lesson_id,'title',l.title,'body',l.body,'mediaId',(
   SELECT x.media_id FROM public.course_media x WHERE x.media_id=s.preview_media_id AND x.lesson_id=l.lesson_id AND x.scope=p_scope AND x.kind='video' AND x.state='ready'))
    FROM public.course_lessons l WHERE l.lesson_id=s.preview_lesson_id);
 ELSIF p_action='video' THEN
  mid:=(p_data->>'mediaId')::uuid;
  SELECT x.* INTO a FROM public.course_media x JOIN public.course_lessons l USING(lesson_id) JOIN public.course_modules m USING(module_id)
   WHERE x.media_id=mid AND x.scope=p_scope AND x.kind='video' AND x.state='ready' AND m.course_id=p_course
   AND (x.media_id=s.promo_media_id OR (x.media_id=s.preview_media_id AND x.lesson_id=s.preview_lesson_id));
  IF NOT FOUND THEN RAISE EXCEPTION 'Preview unavailable' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('kind','video','playbackId',a.playback_id);
 ELSIF p_action='wishlist' THEN
  IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Owner cannot save own course' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(p_data->'saved') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid wishlist' USING ERRCODE='22023'; END IF;
  flag:=(p_data->>'saved')::boolean;
  IF flag THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('course-wishlist:'||p_actor,0));
   IF NOT EXISTS(SELECT 1 FROM public.course_wishlists WHERE course_id=p_course AND scope=p_scope AND user_id=p_actor)
     AND (SELECT count(*) FROM public.course_wishlists WHERE user_id=p_actor AND scope=p_scope)>=500 THEN RAISE EXCEPTION 'Wishlist limit' USING ERRCODE='P0429'; END IF;
   INSERT INTO public.course_wishlists(course_id,scope,user_id) VALUES(p_course,p_scope,p_actor) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM public.course_wishlists WHERE course_id=p_course AND scope=p_scope AND user_id=p_actor; END IF;
  RETURN jsonb_build_object('wishlisted',flag);
 ELSIF p_action IN ('review','review_remove') THEN
  IF c.tutor_id=p_actor OR NOT EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor)
   THEN RAISE EXCEPTION 'Enrolment required' USING ERRCODE='42501'; END IF;
  IF p_action='review_remove' THEN
   DELETE FROM public.course_reviews WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor;
  ELSE
   IF jsonb_typeof(p_data->'rating') IS DISTINCT FROM 'number' OR (p_data->>'rating') !~ '^[1-5]$' OR jsonb_typeof(p_data->'body') IS DISTINCT FROM 'string' OR length(p_data->>'body')>2000
    THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
   score:=(p_data->>'rating')::integer; review_body:=btrim(p_data->>'body');
   INSERT INTO public.course_reviews AS r(course_id,scope,learner_id,rating,body) VALUES(p_course,p_scope,p_actor,score,review_body)
   ON CONFLICT(course_id,scope,learner_id) DO UPDATE SET rating=excluded.rating,body=excluded.body,updated_at=clock_timestamp()
   WHERE (r.rating,r.body) IS DISTINCT FROM (excluded.rating,excluded.body);
  END IF;
  RETURN jsonb_build_object('saved',true)||public.course_marketplace_card(c,p_actor);
 ELSIF p_action='reviews' THEN
  IF jsonb_typeof(p_data->'offset') IS DISTINCT FROM 'number' OR (p_data->>'offset') !~ '^[0-9]{1,6}$' THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  page:=(p_data->>'offset')::integer;
  IF page>100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.updated_at DESC,q.learner_id),'[]'::jsonb) INTO items FROM (
   SELECT r.updated_at,r.learner_id,jsonb_build_object('author',u.full_name,'rating',r.rating,'body',r.body,'updatedAt',r.updated_at) item
   FROM public.course_reviews r JOIN public.users u ON u.id=r.learner_id WHERE r.course_id=p_course AND r.scope=p_scope
   AND public.course_review_visible(p_actor,r.learner_id,p_course,p_scope,c.tutor_id)
   ORDER BY r.updated_at DESC,r.learner_id LIMIT 11 OFFSET page) q;
  RETURN public.course_marketplace_card(c,p_actor)||jsonb_build_object('reviews',items-10,'more',jsonb_array_length(items)>10,
   'mine',(SELECT jsonb_build_object('rating',rating,'body',body) FROM public.course_reviews WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor),
   'canReview',c.tutor_id<>p_actor AND EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor));
 ELSIF p_action='related' THEN
  SELECT coalesce(jsonb_agg(q.item ORDER BY q.same_subject DESC,q.same_level DESC,q.published_at DESC,q.course_id),'[]'::jsonb) INTO items FROM (
   SELECT x.course_id,x.published_at,lower(x.subject)=lower(c.subject) same_subject,x.level=c.level same_level,public.course_card(x,p_actor) item
   FROM public.learning_courses x WHERE x.course_id<>p_course AND x.status='published' AND x.publication_scope=p_scope
    AND public.course_visible(p_actor,x.tutor_id) AND (lower(x.subject)=lower(c.subject) OR x.tutor_id=c.tutor_id)
   ORDER BY same_subject DESC,same_level DESC,x.published_at DESC,x.course_id LIMIT 4) q;
  RETURN jsonb_build_object('courses',items);
 END IF;
 RAISE EXCEPTION 'Invalid marketplace action' USING ERRCODE='22023';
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
    || public.course_marketplace_card(c,p_actor)
  FROM (SELECT 1) dummy LEFT JOIN public.course_enrolments e ON e.course_id=(c).course_id
    AND e.scope=(c).publication_scope AND e.learner_id=p_actor;
$$;
CREATE OR REPLACE FUNCTION public.course_catalog(p_actor bigint,p_scope text,p_view text,p_query text,p_level text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE items jsonb; n integer;
BEGIN
  PERFORM public.course_require_reader(p_actor,p_scope);
  IF p_view IS NULL OR p_view NOT IN ('discover','learning','teaching','wishlist') OR p_query IS NULL OR length(p_query)>100
    OR p_level IS NULL OR p_level NOT IN ('','all','beginner','intermediate','advanced') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000
  THEN RAISE EXCEPTION 'Invalid filter' USING ERRCODE='22023'; END IF;
  IF p_view='teaching' THEN PERFORM public.course_require_manager(p_actor); END IF;
  WITH selected AS (
    SELECT c.course_id,CASE WHEN p_view='learning' THEN coalesce(e.last_opened_at,e.enrolled_at) ELSE c.published_at END AS sort_time
    FROM public.learning_courses c JOIN public.users u ON u.id=c.tutor_id
    LEFT JOIN public.course_enrolments e ON e.course_id=c.course_id AND e.learner_id=p_actor AND e.scope=p_scope
    WHERE c.status='published' AND c.publication_scope=p_scope AND public.course_visible(p_actor,c.tutor_id)
      AND (p_view='discover' OR (p_view='learning' AND e.learner_id IS NOT NULL) OR (p_view='teaching' AND c.tutor_id=p_actor) OR (p_view='wishlist' AND EXISTS(SELECT 1 FROM public.course_wishlists w WHERE w.course_id=c.course_id AND w.scope=p_scope AND w.user_id=p_actor)))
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
REVOKE ALL ON FUNCTION public.course_review_visible(bigint,bigint,uuid,text,bigint),public.course_marketplace_card(public.learning_courses,bigint),public.course_marketplace(bigint,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_marketplace(bigint,uuid,text,text,jsonb) TO tulinkup_backend;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

-- Draft-only authoring. Course identity, tutor approval, and enrolment
-- separation are inherited from 096. No public learner access is granted.
ALTER TABLE public.learning_courses ADD COLUMN content_revision integer NOT NULL DEFAULT 1 CHECK(content_revision>0);
CREATE TABLE public.course_modules (
  module_id uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES public.learning_courses(course_id) ON DELETE RESTRICT,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 150 AND title ~ '[^[:space:]]'),
  description text NOT NULL DEFAULT '' CHECK(char_length(description)<=1000),
  position integer NOT NULL CHECK(position BETWEEN 1 AND 30),
  UNIQUE(course_id,position) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.course_lessons (
  lesson_id uuid PRIMARY KEY,
  module_id uuid NOT NULL REFERENCES public.course_modules(module_id) ON DELETE RESTRICT,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 150 AND title ~ '[^[:space:]]'),
  body text NOT NULL DEFAULT '' CHECK(char_length(body)<=10000),
  position integer NOT NULL CHECK(position BETWEEN 1 AND 100),
  UNIQUE(module_id,position) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.course_lesson_links (
  link_id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES public.course_lessons(lesson_id) ON DELETE CASCADE,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 150 AND title ~ '[^[:space:]]'),
  url text NOT NULL CHECK(char_length(url)<=2000 AND url ~ '^https://[^/@[:space:]][^[:space:]]*$' AND url !~ '^https://[^/]*@'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX course_links_lesson_idx ON public.course_lesson_links(lesson_id,created_at,link_id);
CREATE TABLE public.course_media (
  media_id uuid PRIMARY KEY,
  lesson_id uuid NOT NULL REFERENCES public.course_lessons(lesson_id) ON DELETE RESTRICT,
  scope text NOT NULL CHECK(char_length(scope) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK(kind IN('video','pdf')),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 150 AND title ~ '[^[:space:]]'),
  size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 524288000),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN('reserved','uploading','ready','cleanup','failed','deleted')),
  upload_id text UNIQUE CHECK(upload_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  asset_id text UNIQUE CHECK(asset_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  playback_id text UNIQUE CHECK(playback_id ~ '^[A-Za-z0-9_-]{1,255}$'),
  duration_seconds numeric(10,3) CHECK(duration_seconds>0 AND duration_seconds<=7200),
  object_key text UNIQUE,
  failure boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  next_check_at timestamptz NOT NULL,
  lease_token uuid,
  lease_until timestamptz,
  CHECK((lease_token IS NULL)=(lease_until IS NULL)),
  CHECK((kind='pdf' AND object_key IS NOT NULL AND object_key ~ '^[a-f0-9-]{36}/[a-f0-9-]{36}/[a-f0-9-]{36}[.]pdf$' AND size_bytes<=3145728 AND upload_id IS NULL AND asset_id IS NULL AND playback_id IS NULL AND duration_seconds IS NULL)
     OR (kind='video' AND object_key IS NULL)),
  CHECK(state<>'ready' OR (kind='pdf' OR (upload_id IS NOT NULL AND asset_id IS NOT NULL AND playback_id IS NOT NULL AND duration_seconds IS NOT NULL)))
);
CREATE UNIQUE INDEX course_one_current_video_idx ON public.course_media(lesson_id,scope) WHERE kind='video' AND state NOT IN('failed','deleted');
CREATE INDEX course_media_lesson_idx ON public.course_media(lesson_id,scope,created_at);
CREATE INDEX course_media_work_idx ON public.course_media(scope,next_check_at) WHERE state IN('reserved','uploading','cleanup');
CREATE TABLE public.course_media_limits (
  tutor_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  kind text NOT NULL CHECK(kind IN('video','pdf')),
  used integer NOT NULL CHECK(used BETWEEN 1 AND 40),
  PRIMARY KEY(tutor_id,day,kind)
);
ALTER TABLE public.course_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_lesson_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_media_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_modules,public.course_lessons,public.course_lesson_links,public.course_media,public.course_media_limits FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- The private course bucket is created through the Storage API, not SQL.
-- Prevent broad existing client policies from exposing objects in this bucket.
CREATE POLICY course_materials_backend_only ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon,authenticated USING(bucket_id<>'course-materials') WITH CHECK(bucket_id<>'course-materials');

CREATE FUNCTION public.course_lock_draft(p_actor bigint,p_course uuid)
RETURNS public.learning_courses LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
  PERFORM public.course_require_manager(p_actor);
  SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Course not found.' USING ERRCODE='P0404'; END IF;
  IF c.status<>'draft' THEN RAISE EXCEPTION 'Restore the course draft first.' USING ERRCODE='P0409'; END IF;
  RETURN c;
END;
$$;
CREATE FUNCTION public.course_assert_lesson(p_course uuid,p_lesson uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.course_lessons l JOIN public.course_modules m USING(module_id) WHERE l.lesson_id=p_lesson AND m.course_id=p_course)
  THEN RAISE EXCEPTION 'Lesson not found.' USING ERRCODE='P0404'; END IF;
END;
$$;
CREATE FUNCTION public.course_media_record(a public.course_media)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT jsonb_build_object('mediaId',(a).media_id,'kind',(a).kind,'title',(a).title,'state',(a).state,
    'sizeBytes',(a).size_bytes,'durationSeconds',(a).duration_seconds,'failure',(a).failure);
$$;

CREATE FUNCTION public.course_builder(p_actor bigint,p_course uuid,p_lesson uuid,p_scope text)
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
      'links',COALESCE((SELECT jsonb_agg(jsonb_build_object('linkId',r.link_id,'title',r.title,'url',r.url) ORDER BY r.created_at,r.link_id)
        FROM public.course_lesson_links r WHERE r.lesson_id=l.lesson_id),'[]'::jsonb),
      'media',COALESCE((SELECT jsonb_agg(public.course_media_record(a) ORDER BY a.created_at,a.media_id)
        FROM public.course_media a WHERE a.lesson_id=l.lesson_id AND a.scope=p_scope AND a.state<>'deleted'),'[]'::jsonb))
      INTO v_lesson FROM public.course_lessons l WHERE l.lesson_id=p_lesson;
  END IF;
  RETURN jsonb_build_object('course',public.course_draft_record(c),'revision',c.content_revision,'modules',v_modules,'lesson',v_lesson);
END;
$$;

CREATE FUNCTION public.course_content_fields(p jsonb,keys text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN p IS NOT NULL AND jsonb_typeof(p)='object' THEN
    (SELECT count(*) FROM jsonb_object_keys(p))=cardinality(keys) AND p ?& keys
    AND NOT EXISTS(SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value)<>'string') ELSE false END;
$$;
CREATE FUNCTION public.course_content_apply(p_actor bigint,p_course uuid,p_revision integer,p_action text,p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; m public.course_modules%ROWTYPE; l public.course_lessons%ROWTYPE;
  mid uuid; lid uuid; rid uuid; newpos integer; oldpos integer; n integer; title_text text; details text; dir integer; link_url text;
BEGIN
  c:=public.course_lock_draft(p_actor,p_course);
  IF p_revision IS DISTINCT FROM c.content_revision THEN RAISE EXCEPTION 'Course content has changed.' USING ERRCODE='P0409'; END IF;
  CASE p_action
  WHEN 'module_add','module_edit' THEN
    IF NOT public.course_content_fields(p,ARRAY['moduleId','title','description']) THEN RAISE EXCEPTION 'Invalid module.' USING ERRCODE='22023'; END IF;
    mid:=(p->>'moduleId')::uuid; title_text:=btrim(p->>'title'); details:=btrim(p->>'description');
    IF title_text !~ '[^[:space:]]' OR char_length(title_text)>150 OR char_length(details)>1000 THEN RAISE EXCEPTION 'Invalid module.' USING ERRCODE='22023'; END IF;
    IF p_action='module_add' THEN
      SELECT count(*)::integer INTO n FROM public.course_modules WHERE course_id=p_course;
      IF n>=30 THEN RAISE EXCEPTION 'Module limit reached.' USING ERRCODE='P0429'; END IF;
      INSERT INTO public.course_modules(module_id,course_id,title,description,position) VALUES(mid,p_course,title_text,details,n+1);
    ELSE
      UPDATE public.course_modules SET title=title_text,description=details WHERE module_id=mid AND course_id=p_course;
      IF NOT FOUND THEN RAISE EXCEPTION 'Module not found.' USING ERRCODE='P0404'; END IF;
    END IF;
  WHEN 'module_move','module_delete' THEN
    IF NOT public.course_content_fields(p,CASE WHEN p_action='module_move' THEN ARRAY['moduleId','direction'] ELSE ARRAY['moduleId'] END)
    THEN RAISE EXCEPTION 'Invalid module action.' USING ERRCODE='22023'; END IF;
    mid:=(p->>'moduleId')::uuid;
    SELECT * INTO m FROM public.course_modules WHERE module_id=mid AND course_id=p_course;
    IF NOT FOUND THEN RAISE EXCEPTION 'Module not found.' USING ERRCODE='P0404'; END IF;
    IF p_action='module_delete' THEN
      IF EXISTS(SELECT 1 FROM public.course_lessons WHERE module_id=mid) THEN RAISE EXCEPTION 'Remove lessons first.' USING ERRCODE='P0409'; END IF;
      DELETE FROM public.course_modules WHERE module_id=mid;
      UPDATE public.course_modules SET position=position-1 WHERE course_id=p_course AND position>m.position;
    ELSE
      dir:=CASE p->>'direction' WHEN 'up' THEN -1 WHEN 'down' THEN 1 ELSE 0 END;
      IF dir=0 THEN RAISE EXCEPTION 'Invalid move.' USING ERRCODE='22023'; END IF;
      newpos:=m.position+dir;
      IF NOT EXISTS(SELECT 1 FROM public.course_modules WHERE course_id=p_course AND position=newpos) THEN RAISE EXCEPTION 'Cannot move module.' USING ERRCODE='P0409'; END IF;
      UPDATE public.course_modules SET position=CASE WHEN module_id=mid THEN newpos ELSE m.position END
        WHERE course_id=p_course AND position IN(m.position,newpos);
    END IF;
  WHEN 'lesson_add','lesson_edit' THEN
    IF NOT public.course_content_fields(p,CASE WHEN p_action='lesson_add' THEN ARRAY['moduleId','lessonId','title','body'] ELSE ARRAY['lessonId','title','body'] END)
    THEN RAISE EXCEPTION 'Invalid lesson.' USING ERRCODE='22023'; END IF;
    lid:=(p->>'lessonId')::uuid; title_text:=btrim(p->>'title'); details:=p->>'body';
    IF title_text !~ '[^[:space:]]' OR char_length(title_text)>150 OR char_length(details)>10000 THEN RAISE EXCEPTION 'Invalid lesson.' USING ERRCODE='22023'; END IF;
    IF p_action='lesson_add' THEN
      mid:=(p->>'moduleId')::uuid;
      IF NOT EXISTS(SELECT 1 FROM public.course_modules WHERE module_id=mid AND course_id=p_course) THEN RAISE EXCEPTION 'Module not found.' USING ERRCODE='P0404'; END IF;
      IF (SELECT count(*) FROM public.course_lessons l2 JOIN public.course_modules m2 USING(module_id) WHERE m2.course_id=p_course)>=100 THEN RAISE EXCEPTION 'Lesson limit reached.' USING ERRCODE='P0429'; END IF;
      SELECT count(*)::integer INTO n FROM public.course_lessons WHERE module_id=mid;
      INSERT INTO public.course_lessons(lesson_id,module_id,title,body,position) VALUES(lid,mid,title_text,details,n+1);
    ELSE
      PERFORM public.course_assert_lesson(p_course,lid);
      UPDATE public.course_lessons SET title=title_text,body=details WHERE lesson_id=lid;
    END IF;
  WHEN 'lesson_move','lesson_delete' THEN
    IF NOT public.course_content_fields(p,CASE WHEN p_action='lesson_move' THEN ARRAY['lessonId','direction'] ELSE ARRAY['lessonId'] END)
    THEN RAISE EXCEPTION 'Invalid lesson action.' USING ERRCODE='22023'; END IF;
    lid:=(p->>'lessonId')::uuid; PERFORM public.course_assert_lesson(p_course,lid);
    SELECT * INTO l FROM public.course_lessons WHERE lesson_id=lid;
    IF p_action='lesson_delete' THEN
      IF EXISTS(SELECT 1 FROM public.course_media WHERE lesson_id=lid AND state<>'deleted') OR EXISTS(SELECT 1 FROM public.course_lesson_links WHERE lesson_id=lid)
      THEN RAISE EXCEPTION 'Remove lesson materials first.' USING ERRCODE='P0409'; END IF;
      DELETE FROM public.course_media WHERE lesson_id=lid AND state='deleted';
      DELETE FROM public.course_lessons WHERE lesson_id=lid;
      UPDATE public.course_lessons SET position=position-1 WHERE module_id=l.module_id AND position>l.position;
    ELSE
      dir:=CASE p->>'direction' WHEN 'up' THEN -1 WHEN 'down' THEN 1 ELSE 0 END;
      IF dir=0 THEN RAISE EXCEPTION 'Invalid move.' USING ERRCODE='22023'; END IF;
      newpos:=l.position+dir;
      IF NOT EXISTS(SELECT 1 FROM public.course_lessons WHERE module_id=l.module_id AND position=newpos) THEN RAISE EXCEPTION 'Cannot move lesson.' USING ERRCODE='P0409'; END IF;
      UPDATE public.course_lessons SET position=CASE WHEN lesson_id=lid THEN newpos ELSE l.position END
        WHERE module_id=l.module_id AND position IN(l.position,newpos);
    END IF;
  WHEN 'link_add','link_delete' THEN
    IF NOT public.course_content_fields(p,CASE WHEN p_action='link_add' THEN ARRAY['lessonId','linkId','title','url'] ELSE ARRAY['lessonId','linkId'] END)
    THEN RAISE EXCEPTION 'Invalid resource.' USING ERRCODE='22023'; END IF;
    lid:=(p->>'lessonId')::uuid; rid:=(p->>'linkId')::uuid; PERFORM public.course_assert_lesson(p_course,lid);
    IF p_action='link_add' THEN
      title_text:=btrim(p->>'title'); link_url:=p->>'url';
      IF title_text !~ '[^[:space:]]' OR char_length(title_text)>150 OR char_length(link_url)>2000 OR link_url !~ '^https://[^/@[:space:]][^[:space:]]*$' OR link_url ~ '^https://[^/]*@' THEN RAISE EXCEPTION 'Invalid resource URL.' USING ERRCODE='22023'; END IF;
      IF (SELECT count(*) FROM public.course_lesson_links WHERE lesson_id=lid)>=10 THEN RAISE EXCEPTION 'Resource limit reached.' USING ERRCODE='P0429'; END IF;
      INSERT INTO public.course_lesson_links(link_id,lesson_id,title,url) VALUES(rid,lid,title_text,link_url);
    ELSE
      DELETE FROM public.course_lesson_links WHERE link_id=rid AND lesson_id=lid;
      IF NOT FOUND THEN RAISE EXCEPTION 'Resource not found.' USING ERRCODE='P0404'; END IF;
    END IF;
  ELSE RAISE EXCEPTION 'Invalid content action.' USING ERRCODE='22023';
  END CASE;
  UPDATE public.learning_courses SET content_revision=content_revision+1,updated_at=clock_timestamp() WHERE course_id=p_course RETURNING content_revision INTO n;
  RETURN jsonb_build_object('revision',n);
END;
$$;

CREATE FUNCTION public.course_media_reserve(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_kind text,p_title text,p_size bigint,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE; day_key date:=(now() AT TIME ZONE 'UTC')::date; quota integer; max_count integer; object_path text;
BEGIN
  PERFORM public.course_lock_draft(p_actor,p_course); PERFORM public.course_assert_lesson(p_course,p_lesson);
  IF p_media IS NULL OR p_scope IS NULL OR char_length(p_scope) NOT BETWEEN 1 AND 200 OR p_kind IS NULL OR p_kind NOT IN('video','pdf') OR p_title IS NULL OR char_length(p_title)>150 OR p_title !~ '[^[:space:]]' OR p_size IS NULL OR p_size<1 OR p_size>(CASE WHEN p_kind='video' THEN 524288000 ELSE 3145728 END)
    THEN RAISE EXCEPTION 'Invalid media.' USING ERRCODE='22023'; END IF;
  IF p_kind='video' AND EXISTS(SELECT 1 FROM public.course_media WHERE lesson_id=p_lesson AND scope=p_scope AND kind='video' AND state NOT IN('failed','deleted'))
  THEN RAISE EXCEPTION 'Remove existing video first.' USING ERRCODE='P0409'; END IF;
  IF (SELECT count(*) FROM public.course_media WHERE lesson_id=p_lesson AND state<>'deleted')>=12 THEN RAISE EXCEPTION 'Lesson media limit reached.' USING ERRCODE='P0429'; END IF;
  max_count:=CASE WHEN p_kind='video' THEN 10 ELSE 40 END;
  INSERT INTO public.course_media_limits AS limits(tutor_id,day,kind,used) VALUES(p_actor,day_key,p_kind,1)
    ON CONFLICT(tutor_id,day,kind) DO UPDATE SET used=limits.used+1 WHERE limits.used<max_count RETURNING used INTO quota;
  IF NOT FOUND THEN RAISE EXCEPTION 'Daily upload limit reached.' USING ERRCODE='P0429'; END IF;
  IF p_kind='pdf' THEN object_path:=p_course::text||'/'||p_lesson::text||'/'||p_media::text||'.pdf'; END IF;
  INSERT INTO public.course_media(media_id,lesson_id,scope,kind,title,size_bytes,object_key,expires_at,next_check_at)
    VALUES(p_media,p_lesson,p_scope,p_kind,btrim(p_title),p_size,object_path,now()+CASE WHEN p_kind='video' THEN interval '3 hours' ELSE interval '5 minutes' END,now()+interval '5 minutes')
    RETURNING * INTO a;
  RETURN jsonb_build_object('mediaId',a.media_id,'objectKey',a.object_key);
END;
$$;
CREATE FUNCTION public.course_media_attach(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_scope text,p_upload text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  PERFORM public.course_lock_draft(p_actor,p_course); PERFORM public.course_assert_lesson(p_course,p_lesson);
  SELECT * INTO a FROM public.course_media WHERE media_id=p_media AND lesson_id=p_lesson AND scope=p_scope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Media not found.' USING ERRCODE='P0404'; END IF;
  IF a.state<>'reserved' OR a.expires_at<=clock_timestamp() OR a.lease_token IS NOT NULL OR
    (a.kind='video' AND (p_upload IS NULL OR p_upload !~ '^[A-Za-z0-9_-]{1,255}$')) OR (a.kind='pdf' AND p_upload IS NOT NULL)
  THEN RAISE EXCEPTION 'Media unavailable.' USING ERRCODE='P0409'; END IF;
  UPDATE public.course_media SET state=CASE WHEN kind='video' THEN 'uploading' ELSE 'ready' END,upload_id=p_upload,next_check_at=now()+interval '15 seconds'
    WHERE media_id=p_media RETURNING * INTO a;
  RETURN public.course_media_record(a);
END;
$$;
CREATE FUNCTION public.course_media_remove(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  PERFORM public.course_lock_draft(p_actor,p_course); PERFORM public.course_assert_lesson(p_course,p_lesson);
  SELECT * INTO a FROM public.course_media WHERE media_id=p_media AND lesson_id=p_lesson AND scope=p_scope FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Media not found.' USING ERRCODE='P0404'; END IF;
  IF a.state='deleted' THEN RETURN jsonb_build_object('removed',true); END IF;
  UPDATE public.course_media SET state=CASE WHEN state='failed' THEN 'deleted' ELSE 'cleanup' END,failure=false,
    playback_id=NULL,next_check_at=CASE WHEN state='reserved' THEN GREATEST(next_check_at,clock_timestamp()+interval '2 minutes') ELSE now() END
    WHERE media_id=p_media;
  RETURN jsonb_build_object('removed',true);
END;
$$;
CREATE FUNCTION public.course_media_access(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  PERFORM public.course_lock_draft(p_actor,p_course); PERFORM public.course_assert_lesson(p_course,p_lesson);
  SELECT * INTO a FROM public.course_media WHERE media_id=p_media AND lesson_id=p_lesson AND scope=p_scope AND state='ready';
  IF NOT FOUND THEN RAISE EXCEPTION 'Media not found.' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('kind',a.kind,'playbackId',a.playback_id,'objectKey',a.object_key,'title',a.title);
END;
$$;

-- Worker claims only its environment. Leases survive restarts and cleanup
-- is retried durably. Expired reservations are removed even when no UI is open.
CREATE FUNCTION public.course_media_claim(p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.course_media WHERE scope=p_scope AND state IN('reserved','uploading','cleanup')
    AND next_check_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())
    ORDER BY next_check_at,media_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('job',NULL); END IF;
  UPDATE public.course_media SET
    state=CASE WHEN state='reserved' OR (state='uploading' AND expires_at<=clock_timestamp()) THEN 'cleanup' ELSE state END,
    failure=CASE WHEN state='reserved' OR (state='uploading' AND expires_at<=clock_timestamp()) THEN true ELSE failure END,
    lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
    WHERE media_id=a.media_id RETURNING * INTO a;
  RETURN jsonb_build_object('job',jsonb_build_object('mediaId',a.media_id,'lease',a.lease_token,'state',a.state,'kind',a.kind,
    'uploadId',a.upload_id,'assetId',a.asset_id,'objectKey',a.object_key));
END;
$$;
CREATE FUNCTION public.course_media_finish(p_scope text,p_media uuid,p_lease uuid,p_outcome text,p_asset text,p_playback text,p_duration numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.course_media%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.course_media WHERE media_id=p_media AND scope=p_scope AND lease_token=p_lease AND lease_until>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('updated',false); END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN('wait','ready','fail','cleaned','retry') THEN RAISE EXCEPTION 'Invalid outcome.' USING ERRCODE='22023'; END IF;
  IF p_outcome='ready' AND a.state='uploading' THEN
    IF a.kind<>'video' OR p_asset IS NULL OR p_asset !~ '^[A-Za-z0-9_-]{1,255}$' OR p_playback IS NULL OR p_playback !~ '^[A-Za-z0-9_-]{1,255}$' OR p_duration IS NULL OR p_duration<=0 OR p_duration>7200
      THEN RAISE EXCEPTION 'Invalid video readiness.' USING ERRCODE='22023'; END IF;
    UPDATE public.course_media SET state='ready',asset_id=p_asset,playback_id=p_playback,duration_seconds=p_duration,
      lease_token=NULL,lease_until=NULL WHERE media_id=p_media;
  ELSIF p_outcome='cleaned' AND a.state='cleanup' THEN
    UPDATE public.course_media SET state=CASE WHEN failure THEN 'failed' ELSE 'deleted' END,playback_id=NULL,lease_token=NULL,lease_until=NULL WHERE media_id=p_media;
  ELSIF p_outcome='fail' AND a.state='uploading' THEN
    UPDATE public.course_media SET state='cleanup',failure=true,lease_token=NULL,lease_until=NULL,next_check_at=now() WHERE media_id=p_media;
  ELSE
    -- A removal may have happened while checking Mux. Never revive it.
    UPDATE public.course_media SET lease_token=NULL,lease_until=NULL,
      next_check_at=clock_timestamp()+CASE WHEN p_outcome='retry' THEN interval '1 minute' WHEN state='cleanup' THEN interval '2 seconds' ELSE interval '20 seconds' END
      WHERE media_id=p_media;
  END IF;
  RETURN jsonb_build_object('updated',true);
END;
$$;

REVOKE ALL ON FUNCTION public.course_lock_draft(bigint,uuid),public.course_assert_lesson(uuid,uuid),public.course_media_record(public.course_media),public.course_content_fields(jsonb,text[]),
 public.course_builder(bigint,uuid,uuid,text),public.course_content_apply(bigint,uuid,integer,text,jsonb),public.course_media_reserve(bigint,uuid,uuid,uuid,text,text,bigint,text),
 public.course_media_attach(bigint,uuid,uuid,uuid,text,text),public.course_media_remove(bigint,uuid,uuid,uuid,text),public.course_media_access(bigint,uuid,uuid,uuid,text),
 public.course_media_claim(text),public.course_media_finish(text,uuid,uuid,text,text,text,numeric) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_builder(bigint,uuid,uuid,text),public.course_content_apply(bigint,uuid,integer,text,jsonb),public.course_media_reserve(bigint,uuid,uuid,uuid,text,text,bigint,text),
 public.course_media_attach(bigint,uuid,uuid,uuid,text,text),public.course_media_remove(bigint,uuid,uuid,uuid,text),public.course_media_access(bigint,uuid,uuid,uuid,text),
 public.course_media_claim(text),public.course_media_finish(text,uuid,uuid,text,text,text,numeric) TO tulinkup_backend;
COMMIT;

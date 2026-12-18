BEGIN;
SET LOCAL lock_timeout='5s';

-- One progress record per enrolled learner and immutable ready video.
CREATE TABLE public.course_video_progress(
 media_id uuid NOT NULL REFERENCES public.course_media(media_id) ON DELETE CASCADE,
 course_id uuid NOT NULL, learner_id bigint NOT NULL, scope text NOT NULL,
 position_seconds numeric(10,3) NOT NULL CHECK(position_seconds BETWEEN 0 AND 7200),
 watched int4multirange NOT NULL DEFAULT '{}'::int4multirange,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(media_id,learner_id,scope),
 FOREIGN KEY(course_id,learner_id,scope) REFERENCES public.course_enrolments(course_id,learner_id,scope) ON DELETE CASCADE
);
CREATE TABLE public.course_video_captions(
 media_id uuid NOT NULL REFERENCES public.course_media(media_id) ON DELETE CASCADE,
 language text NOT NULL CHECK(language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$'),
 kind text NOT NULL CHECK(kind IN ('captions','subtitles')),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 60),
 vtt text NOT NULL CHECK(octet_length(vtt) BETWEEN 8 AND 32000 AND left(vtt,6)='WEBVTT'),
 PRIMARY KEY(media_id,language,kind)
);
ALTER TABLE public.course_video_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_video_captions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_video_progress,public.course_video_captions FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_video_learning(p_actor bigint,p_course uuid,p_lesson uuid,p_media uuid,p_scope text,
 p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; a public.course_media%ROWTYPE; v public.course_video_progress%ROWTYPE;
 tracks jsonb; ranges jsonb; incoming int4multirange; entry jsonb; s integer; e integer; lim integer; watched_seconds integer;
 pos numeric; finish boolean; completed jsonb; l text; k text; label_text text; vtt_text text;
BEGIN
 IF p_action IN ('caption_list','caption_set','caption_remove') THEN
  c:=public.course_lock_draft(p_actor,p_course);
 ELSE
  c:=public.course_readable(p_actor,p_course,p_scope,true);
 END IF;
 PERFORM public.course_assert_lesson(p_course,p_lesson);
 SELECT * INTO a FROM public.course_media WHERE media_id=p_media AND lesson_id=p_lesson AND scope=p_scope AND kind='video' AND state='ready' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Video not found' USING ERRCODE='P0404'; END IF;
 lim:=ceil(a.duration_seconds)::integer;
 IF p_action='study' OR p_action='caption_list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('language',t.language,'kind',t.kind,'label',t.label,'vtt',t.vtt) ORDER BY t.language,t.kind),'[]'::jsonb)
    INTO tracks FROM public.course_video_captions t WHERE t.media_id=p_media;
  IF p_action='caption_list' OR c.tutor_id=p_actor THEN RETURN jsonb_build_object('tracks',tracks,'position',0,'ranges','[]'::jsonb,'watchedPercent',0); END IF;
  SELECT * INTO v FROM public.course_video_progress WHERE media_id=p_media AND learner_id=p_actor AND scope=p_scope;
  incoming:=coalesce(v.watched,'{}'::int4multirange);
  SELECT coalesce(jsonb_agg(jsonb_build_array(lower(r),upper(r)) ORDER BY lower(r)),'[]'::jsonb),
   coalesce(sum(upper(r)-lower(r)),0)::integer INTO ranges,watched_seconds FROM unnest(incoming) r;
  RETURN jsonb_build_object('tracks',tracks,'position',coalesce(v.position_seconds,0),'ranges',ranges,
   'watchedPercent',least(100,100*watched_seconds/lim));
 END IF;
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid video request' USING ERRCODE='22023'; END IF;
 IF p_action IN ('caption_set','caption_remove') THEN
  l:=p_payload->>'language'; k:=p_payload->>'kind';
  IF l IS NULL OR l !~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$' OR k IS NULL OR k NOT IN ('captions','subtitles')
   THEN RAISE EXCEPTION 'Invalid language' USING ERRCODE='22023'; END IF;
  IF p_action='caption_remove' THEN
   DELETE FROM public.course_video_captions WHERE media_id=p_media AND language=l AND kind=k;
  ELSE
   label_text:=btrim(p_payload->>'label'); vtt_text:=p_payload->>'vtt';
   IF label_text IS NULL OR length(label_text) NOT BETWEEN 1 AND 60 OR vtt_text IS NULL
     OR octet_length(vtt_text) NOT BETWEEN 8 AND 32000 OR left(vtt_text,7)<>E'WEBVTT\n'
    THEN RAISE EXCEPTION 'Invalid caption file' USING ERRCODE='22023'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.course_video_captions WHERE media_id=p_media AND language=l AND kind=k)
     AND (SELECT count(*) FROM public.course_video_captions WHERE media_id=p_media)>=4
    THEN RAISE EXCEPTION 'Caption track limit' USING ERRCODE='P0429'; END IF;
   INSERT INTO public.course_video_captions(media_id,language,kind,label,vtt) VALUES(p_media,l,k,label_text,vtt_text)
    ON CONFLICT(media_id,language,kind) DO UPDATE SET label=excluded.label,vtt=excluded.vtt;
  END IF;
  RETURN jsonb_build_object('saved',true);
 END IF;
 IF p_action IS DISTINCT FROM 'save' THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Preview only' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_payload->'position') IS DISTINCT FROM 'number' OR jsonb_typeof(p_payload->'ranges') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_payload->'finish') IS DISTINCT FROM 'boolean' OR jsonb_array_length(p_payload->'ranges')>120
  THEN RAISE EXCEPTION 'Invalid video progress' USING ERRCODE='22023'; END IF;
 pos:=(p_payload->>'position')::numeric; finish:=(p_payload->>'finish')::boolean;
 IF pos<0 OR pos>lim+2 THEN RAISE EXCEPTION 'Invalid video position' USING ERRCODE='22023'; END IF;
 pos:=least(pos,a.duration_seconds);
 incoming:='{}'::int4multirange;
 FOR entry IN SELECT value FROM jsonb_array_elements(p_payload->'ranges') LOOP
  IF jsonb_typeof(entry) IS DISTINCT FROM 'array' OR jsonb_array_length(entry)<>2
   OR (entry->>0) !~ '^[0-9]{1,4}$' OR (entry->>1) !~ '^[0-9]{1,4}$'
   THEN RAISE EXCEPTION 'Invalid watched range' USING ERRCODE='22023'; END IF;
  s:=(entry->>0)::integer; e:=(entry->>1)::integer;
  IF s IS NULL OR e IS NULL OR s>=e OR e>lim THEN RAISE EXCEPTION 'Invalid watched range' USING ERRCODE='22023'; END IF;
  incoming:=incoming+int4multirange(int4range(s,e,'[)'));
 END LOOP;
 -- Same lock order as Phase 9 completion; concurrent clients merge coverage, never erase it.
 PERFORM 1 FROM public.course_enrolments WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Enrolment required' USING ERRCODE='42501'; END IF;
 INSERT INTO public.course_video_progress(media_id,course_id,learner_id,scope,position_seconds,watched)
 VALUES(p_media,p_course,p_actor,p_scope,pos,incoming)
 ON CONFLICT(media_id,learner_id,scope) DO UPDATE SET position_seconds=excluded.position_seconds,
  watched=course_video_progress.watched+excluded.watched,updated_at=clock_timestamp()
 RETURNING * INTO v;
 SELECT coalesce(sum(upper(r)-lower(r)),0)::integer INTO watched_seconds FROM unnest(v.watched) r;
 -- Keep the existing explicit completion button and all Phase 9 assessment/live requirements.
 IF finish AND pos>=greatest(0,a.duration_seconds-2) AND watched_seconds*100>=90*lim THEN
   completed:=public.course_complete_lesson(p_actor,p_course,p_lesson,p_scope);
 END IF;
 RETURN jsonb_build_object('saved',true,'position',v.position_seconds,'watchedPercent',least(100,100*watched_seconds/lim),'completion',completed);
END;
$$;
REVOKE ALL ON FUNCTION public.course_video_learning(bigint,uuid,uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_video_learning(bigint,uuid,uuid,uuid,text,text,jsonb) TO tulinkup_backend;
COMMIT;

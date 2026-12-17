BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.learning_courses DROP CONSTRAINT course_publication_fields,
 ADD CONSTRAINT course_publication_fields CHECK(
 (status='published' AND publication_scope IS NOT NULL AND published_at IS NOT NULL)
 OR (status<>'published' AND publication_scope IS NULL AND published_at IS NULL));

CREATE TABLE public.course_live_sessions(
 session_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id),
 lesson_id uuid NOT NULL UNIQUE REFERENCES public.course_lessons(lesson_id) ON DELETE RESTRICT,
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 200),
 starts_at timestamptz NOT NULL, minutes integer NOT NULL CHECK(minutes BETWEEN 15 AND 120),
 meeting_id uuid UNIQUE REFERENCES public.meeting_meetings(meeting_id) ON DELETE RESTRICT
);
CREATE INDEX course_live_agenda ON public.course_live_sessions(course_id,scope,starts_at);
CREATE TABLE public.course_live_attendance(
 meeting_id uuid NOT NULL REFERENCES public.course_live_sessions(meeting_id),
 learner_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(meeting_id,learner_id)
);
ALTER TABLE public.course_live_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_live_attendance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_live_sessions,public.course_live_attendance FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_schedule_session(p_actor bigint,p_course uuid,p_scope text,p_revision integer,
 p_lesson uuid,p_start timestamptz,p_minutes integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; v public.course_live_sessions%ROWTYPE;
BEGIN
 PERFORM public.course_require_reader(p_actor,p_scope);
 c:=public.course_lock_draft(p_actor,p_course);
 PERFORM public.course_assert_lesson(p_course,p_lesson);
 IF c.content_revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'Stale' USING ERRCODE='P0409'; END IF;
 SELECT * INTO v FROM public.course_live_sessions WHERE lesson_id=p_lesson;
 IF FOUND AND (v.scope<>p_scope OR v.meeting_id IS NOT NULL) THEN RAISE EXCEPTION 'Locked' USING ERRCODE='P0409'; END IF;
 IF p_start IS NULL AND p_minutes IS NULL THEN
   DELETE FROM public.course_live_sessions WHERE lesson_id=p_lesson AND scope=p_scope;
   IF NOT FOUND THEN RAISE EXCEPTION 'Missing' USING ERRCODE='P0404'; END IF;
 ELSE
   IF c.format='self_paced' OR p_start IS NULL OR p_minutes IS NULL OR p_minutes NOT BETWEEN 15 AND 120
      OR p_start<=clock_timestamp() OR p_start>clock_timestamp()+interval '365 days'
   THEN RAISE EXCEPTION 'Invalid session' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM public.course_live_sessions WHERE course_id=p_course AND lesson_id<>p_lesson
       AND starts_at<p_start+make_interval(mins=>p_minutes) AND starts_at+make_interval(mins=>minutes)>p_start)
      OR public.meeting_schedule_conflicts(p_actor,p_start,p_start+make_interval(mins=>p_minutes))
   THEN RAISE EXCEPTION 'Time conflict' USING ERRCODE='P0410'; END IF;
   INSERT INTO public.course_live_sessions(course_id,lesson_id,scope,starts_at,minutes) VALUES(p_course,p_lesson,p_scope,p_start,p_minutes)
   ON CONFLICT(lesson_id) DO UPDATE SET starts_at=excluded.starts_at,minutes=excluded.minutes,session_id=gen_random_uuid();
 END IF;
 UPDATE public.learning_courses SET content_revision=content_revision+1,updated_at=clock_timestamp() WHERE course_id=p_course;
 RETURN jsonb_build_object('revision',p_revision+1);
END;
$$;

-- Protect all alternate mutation paths, including Meetings invitation links.
CREATE FUNCTION public.course_session_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE mid uuid;
BEGIN
 mid:=CASE WHEN TG_OP='DELETE' THEN OLD.meeting_id ELSE NEW.meeting_id END;
 IF EXISTS(SELECT 1 FROM public.course_live_sessions WHERE meeting_id=mid) THEN
   IF TG_TABLE_NAME='meeting_meetings' THEN
     IF (NEW.title,NEW.description,NEW.starts_at,NEW.ends_at,NEW.host_id,NEW.max_participants)
        IS DISTINCT FROM (OLD.title,OLD.description,OLD.starts_at,OLD.ends_at,OLD.host_id,OLD.max_participants)
        OR (NEW.status='cancelled' AND current_setting('tulinkup.course_manage',true) IS DISTINCT FROM mid::text)
     THEN RAISE EXCEPTION 'Manage from Courses' USING ERRCODE='P0409'; END IF;
   ELSIF TG_TABLE_NAME='meeting_participants' AND TG_OP='INSERT' THEN
     IF NEW.participant_status<>'accepted' OR NOT EXISTS(
       SELECT 1 FROM public.course_live_sessions s JOIN public.course_enrolments e ON e.course_id=s.course_id AND e.scope=s.scope
       WHERE s.meeting_id=mid AND e.learner_id=NEW.user_id)
     THEN RAISE EXCEPTION 'Enrolment only' USING ERRCODE='P0409'; END IF;
   ELSE RAISE EXCEPTION 'Managed by course' USING ERRCODE='P0409';
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER course_guard_room BEFORE UPDATE ON public.meeting_meetings FOR EACH ROW EXECUTE FUNCTION public.course_session_guard();
CREATE TRIGGER course_guard_guests BEFORE INSERT OR UPDATE OR DELETE ON public.meeting_participants FOR EACH ROW EXECUTE FUNCTION public.course_session_guard();
CREATE TRIGGER course_guard_links BEFORE INSERT ON public.meeting_invitation_links FOR EACH ROW EXECUTE FUNCTION public.course_session_guard();

CREATE FUNCTION public.course_live_settings(p_scope text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF current_setting('tulinkup.live_courses_ready',true) IS DISTINCT FROM 'true' THEN
   RAISE EXCEPTION 'Meetings configuration unavailable' USING ERRCODE='P0414';
 END IF;
 PERFORM set_config('tulinkup.meeting_notification_scope',p_scope,true);
 PERFORM set_config('tulinkup.meeting_notifications_enabled','true',true);
 PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','true',true);
END;
$$;

CREATE FUNCTION public.course_sync_sessions(p_course uuid,p_scope text,p_publish boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; s record; mid uuid; st text; total integer;
BEGIN
 SELECT * INTO STRICT c FROM public.learning_courses WHERE course_id=p_course;
 PERFORM public.course_live_settings(p_scope);
 IF EXISTS(SELECT 1 FROM public.course_live_sessions WHERE course_id=p_course AND scope<>p_scope)
 THEN RAISE EXCEPTION 'Scope mismatch' USING ERRCODE='P0409'; END IF;
 SELECT count(*) INTO total FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope;
 IF p_publish AND total>24 THEN RAISE EXCEPTION 'Capacity' USING ERRCODE='P0411'; END IF;
 IF p_publish THEN
  PERFORM public.meeting_lock_schedules(ARRAY(SELECT c.tutor_id UNION SELECT learner_id FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope));
 END IF;
 FOR s IN SELECT x.*,l.title FROM public.course_live_sessions x JOIN public.course_lessons l USING(lesson_id)
   WHERE x.course_id=p_course AND x.scope=p_scope ORDER BY x.starts_at FOR UPDATE OF x
 LOOP
   IF s.meeting_id IS NOT NULL THEN
     SELECT status INTO st FROM public.meeting_meetings WHERE meeting_id=s.meeting_id FOR UPDATE;
     IF st='completed' THEN CONTINUE; END IF;
     IF st IN ('live','ending') OR p_publish THEN RAISE EXCEPTION 'Close class first' USING ERRCODE='P0412'; END IF;
     IF st='scheduled' THEN
       PERFORM set_config('tulinkup.course_manage',s.meeting_id::text,true);
       UPDATE public.meeting_meetings SET status='cancelled',cancelled_at=clock_timestamp(),updated_at=clock_timestamp() WHERE meeting_id=s.meeting_id;
       INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type) VALUES(s.meeting_id,c.tutor_id,'meeting_cancelled');
       PERFORM set_config('tulinkup.course_manage','',true);
     END IF;
     UPDATE public.course_live_sessions SET meeting_id=NULL WHERE session_id=s.session_id;
   ELSIF p_publish THEN
     IF s.starts_at<=clock_timestamp() THEN RAISE EXCEPTION 'Past date' USING ERRCODE='P0413'; END IF;
     INSERT INTO public.meeting_meetings(host_id,title,description,meeting_type,meeting_mode,starts_at,ends_at,max_participants)
     VALUES(c.tutor_id,left(c.title||' · '||s.title,150),'Live course session','scheduled','group',s.starts_at,s.starts_at+make_interval(mins=>s.minutes),25)
     RETURNING meeting_id INTO mid;
     UPDATE public.course_live_sessions SET meeting_id=mid WHERE session_id=s.session_id;
     INSERT INTO public.meeting_participants(meeting_id,user_id,participant_status,responded_at)
     SELECT mid,e.learner_id,'accepted',clock_timestamp() FROM public.course_enrolments e
      WHERE e.course_id=p_course AND e.scope=p_scope;
   END IF;
 END LOOP;
EXCEPTION WHEN SQLSTATE 'P0409' THEN RAISE EXCEPTION 'Schedule conflict' USING ERRCODE='P0410';
END;
$$;

CREATE OR REPLACE FUNCTION public.course_enrol(p_actor bigint,p_course uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,false);
 IF c.tutor_id=p_actor THEN RAISE EXCEPTION 'Owner' USING ERRCODE='P0409'; END IF;
 IF c.format<>'self_paced' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('course-enrol:'||p_course::text,0));
  IF EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course AND learner_id=p_actor AND scope=p_scope)
  THEN RETURN jsonb_build_object('enrolled',true); END IF;
  PERFORM mm.meeting_id FROM public.course_live_sessions s JOIN public.meeting_meetings mm USING(meeting_id) WHERE s.course_id=p_course ORDER BY s.starts_at FOR UPDATE OF mm;
  IF (SELECT count(*) FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope)>=24
    OR EXISTS(SELECT 1 FROM public.course_live_sessions s LEFT JOIN public.meeting_meetings m USING(meeting_id)
       WHERE s.course_id=p_course AND (s.scope<>p_scope OR s.starts_at<=clock_timestamp() OR m.status IS DISTINCT FROM 'scheduled'))
  THEN RAISE EXCEPTION 'Enrolment closed' USING ERRCODE='P0411'; END IF;
  PERFORM public.course_live_settings(p_scope);
 END IF;
 INSERT INTO public.course_enrolments(course_id,learner_id,scope) VALUES(p_course,p_actor,p_scope) ON CONFLICT DO NOTHING;
 IF c.format<>'self_paced' THEN
   BEGIN
    INSERT INTO public.meeting_participants(meeting_id,user_id,participant_status,responded_at)
    SELECT meeting_id,p_actor,'accepted',clock_timestamp() FROM public.course_live_sessions
     WHERE course_id=p_course AND scope=p_scope ORDER BY starts_at;
   EXCEPTION WHEN SQLSTATE 'P0409' THEN RAISE EXCEPTION 'Time conflict' USING ERRCODE='P0410';
   END;
 END IF;
 RETURN jsonb_build_object('enrolled',true);
END;
$$;

-- Called only after an authorized provider join or an observed room participant.
CREATE FUNCTION public.course_record_attendance(p_meeting uuid,p_users bigint[],p_scope text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE n integer;
BEGIN
 IF cardinality(p_users)>25 THEN RAISE EXCEPTION 'Invalid roster' USING ERRCODE='22023'; END IF;
 INSERT INTO public.course_live_attendance(meeting_id,learner_id)
 SELECT s.meeting_id,e.learner_id FROM public.course_live_sessions s
 JOIN public.course_enrolments e ON e.course_id=s.course_id AND e.scope=s.scope
 WHERE s.meeting_id=p_meeting AND s.scope=p_scope AND e.learner_id=ANY(p_users)
   AND public.meeting_room_can_join(e.learner_id,p_meeting)
 ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END;
$$;

CREATE FUNCTION public.course_live_agenda(p_course uuid,p_user bigint,p_scope text,p_owner boolean,p_member boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('lessonId',s.lesson_id,'title',l.title,'startsAt',s.starts_at,
   'minutes',s.minutes,'status',coalesce(m.status,'draft'))
   || CASE WHEN p_member OR p_owner THEN jsonb_build_object('meetingId',m.meeting_id,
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

REVOKE ALL ON FUNCTION public.course_schedule_session(bigint,uuid,text,integer,uuid,timestamptz,integer),
 public.course_record_attendance(uuid,bigint[],text),public.course_session_guard(),public.course_live_settings(text),
 public.course_sync_sessions(uuid,text,boolean),public.course_live_agenda(uuid,bigint,text,boolean,boolean)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_schedule_session(bigint,uuid,text,integer,uuid,timestamptz,integer),
 public.course_record_attendance(uuid,bigint[],text) TO tulinkup_backend;
CREATE OR REPLACE FUNCTION public.meeting_can_access(
    p_actor_id BIGINT,
    p_meeting_id UUID
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT
        public.meeting_is_eligible_user(p_actor_id)
        AND EXISTS (
            SELECT 1
            FROM public.meeting_meetings m
            WHERE m.meeting_id = p_meeting_id
              AND NOT EXISTS(
                SELECT 1 FROM public.course_live_sessions x JOIN public.learning_courses c USING(course_id)
                WHERE x.meeting_id=m.meeting_id AND (
                  c.status<>'published' OR c.publication_scope IS DISTINCT FROM x.scope
                  OR x.scope IS DISTINCT FROM coalesce(nullif(current_setting('tulinkup.meeting_notification_scope',true),''),current_setting('tulinkup.course_scope',true))
                  OR NOT public.course_can_manage(c.tutor_id)
                  OR (p_actor_id<>c.tutor_id AND NOT EXISTS(SELECT 1 FROM public.course_enrolments e
                    WHERE e.course_id=x.course_id AND e.scope=x.scope AND e.learner_id=p_actor_id))
                )
              )
              AND (
                  m.host_id = p_actor_id
                  OR (
                      public.meeting_is_eligible_user(m.host_id)
                      AND NOT public.meeting_users_are_blocked(
                          p_actor_id,
                          m.host_id
                      )
                      AND EXISTS (
                          SELECT 1
                          FROM public.meeting_participants p
                          WHERE p.meeting_id = m.meeting_id
                            AND p.user_id = p_actor_id
                            AND p.participant_status IN (
                                'invited',
                                'accepted'
                            )
                      )
                  )
              )
        );
$function$;
CREATE OR REPLACE FUNCTION public.meeting_public_record(
    p_meeting_id UUID,
    p_actor_id BIGINT
)
RETURNS JSONB
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT jsonb_build_object(
        'meetingId', m.meeting_id,
        'courseId',(SELECT course_id FROM public.course_live_sessions WHERE meeting_id=m.meeting_id),
        'hostId', m.host_id::TEXT,
        'hostName', COALESCE(NULLIF(btrim(CASE WHEN u.role='tutor' THEN tp.display_name ELSE sp.display_name END), ''), u.full_name),
        'participantStatus', CASE WHEN m.host_id=p_actor_id THEN 'host' ELSE p.participant_status END,
        'title', m.title,
        'description', m.description,
        'meetingType', m.meeting_type,
        'meetingMode', m.meeting_mode,
        'status', m.status,
        'startsAt', m.starts_at,
        'endsAt', m.ends_at,
        'maxParticipants', m.max_participants,
        'isHost', m.host_id = p_actor_id,
        'startedAt', m.started_at,
        'endedAt', m.ended_at,
        'cancelledAt', m.cancelled_at,
        'createdAt', m.created_at,
        'updatedAt', m.updated_at
    )
    FROM public.meeting_meetings m
    JOIN public.users u ON u.id=m.host_id
    LEFT JOIN public.student_profiles sp ON sp.user_id=m.host_id
    LEFT JOIN public.tutor_profiles tp ON tp.user_id=m.host_id
    LEFT JOIN public.meeting_participants p ON p.meeting_id=m.meeting_id AND p.user_id=p_actor_id
    WHERE m.meeting_id = p_meeting_id
      AND public.meeting_can_access(
          p_actor_id, p_meeting_id
      );
$function$;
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
  RETURN jsonb_build_object('course',public.course_draft_record(c),'revision',c.content_revision,'modules',v_modules,'lesson',v_lesson,'sessions',public.course_live_agenda(p_course,p_actor,p_scope,true,false));
END;
$$;
CREATE OR REPLACE FUNCTION public.course_overview(p_actor bigint,p_course uuid,p_scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; outline jsonb;
BEGIN
  c:=public.course_readable(p_actor,p_course,p_scope,false);
  SELECT jsonb_agg(jsonb_build_object('title',m.title,'lessons',(
    SELECT jsonb_agg(jsonb_build_object('lessonId',l.lesson_id,'title',l.title) ORDER BY l.position)
    FROM public.course_lessons l WHERE l.module_id=m.module_id)) ORDER BY m.position)
    INTO outline FROM public.course_modules m WHERE m.course_id=p_course;
  RETURN jsonb_build_object('course',public.course_card(c,p_actor),'modules',outline,
    'sessions',public.course_live_agenda(p_course,p_actor,p_scope,c.tutor_id=p_actor,
      EXISTS(SELECT 1 FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope AND learner_id=p_actor)),
    'enrolmentClosed',c.format<>'self_paced' AND (
      (SELECT count(*) FROM public.course_enrolments WHERE course_id=p_course AND scope=p_scope)>=24 OR
      EXISTS(SELECT 1 FROM public.course_live_sessions s JOIN public.meeting_meetings m USING(meeting_id)
       WHERE s.course_id=p_course AND (s.starts_at<=clock_timestamp() OR m.status<>'scheduled'))));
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
  RETURN jsonb_build_object('courseId',c.course_id,'status',c.status,'revision',c.revision);
END;
$$;
CREATE OR REPLACE FUNCTION public.course_task_versions(p_lesson uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY(SELECT activity_id FROM public.course_activities WHERE lesson_id=p_lesson UNION ALL SELECT session_id FROM public.course_live_sessions WHERE lesson_id=p_lesson ORDER BY 1)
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
 SELECT jsonb_agg(jsonb_build_object('kind',a.kind,'title',a.title) ORDER BY a.kind) INTO pending
 FROM public.course_activities a WHERE a.lesson_id=p_lesson AND a.course_id=p_course AND
 CASE WHEN a.kind='quiz' THEN NOT EXISTS(
  SELECT 1 FROM public.course_quiz_attempts q WHERE q.activity_id=a.activity_id AND q.learner_id=p_actor
   AND q.scope=p_scope AND q.score*100>=a.pass_percent*a.points)
 ELSE NOT EXISTS(
  SELECT 1 FROM public.course_submissions s WHERE s.activity_id=a.activity_id AND s.learner_id=p_actor
   AND s.scope=p_scope AND s.course_id=p_course AND s.state='graded') END;
 IF EXISTS(SELECT 1 FROM public.course_live_sessions x LEFT JOIN public.meeting_meetings m USING(meeting_id)
     WHERE x.lesson_id=p_lesson AND (m.status IS DISTINCT FROM 'completed' OR NOT EXISTS(
       SELECT 1 FROM public.course_live_attendance a WHERE a.meeting_id=x.meeting_id AND a.learner_id=p_actor))) THEN
   pending:=coalesce(pending,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('kind','live','title','Attend the live session and wait for it to end.'));
 END IF;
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
COMMIT;

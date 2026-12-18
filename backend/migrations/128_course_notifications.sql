BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.in_app_notifications
    DROP CONSTRAINT in_app_notifications_event_type_check,
    ADD CONSTRAINT in_app_notifications_event_type_check CHECK (event_type IN (
        'account_suspended','account_removed','account_reactivated',
        'tutor_approved','tutor_rejected',
        'booking_requested_student','booking_requested_tutor',
        'booking_accepted_student','booking_accepted_tutor',
        'booking_declined_student','booking_declined_tutor',
        'booking_cancelled_student','booking_cancelled_tutor',
        'booking_completed_student','booking_completed_tutor',
        'session_reminder_60_student','session_reminder_60_tutor',
        'session_reminder_15_student','session_reminder_15_tutor',
        'classroom_started_student','classroom_student_joined_tutor',
        'session_missed_student','session_missed_tutor',
        'meeting_invitation','meeting_invitation_accepted','meeting_invitation_declined',
        'meeting_participant_left','meeting_participant_removed',
        'meeting_appointment_booked','meeting_changed','meeting_cancelled','meeting_started',
        'meeting_scheduled','meeting_join_confirmed','meeting_reminder_60','meeting_reminder_15',
        'course_announcement','course_assignment_due','course_grade_published','course_revision_requested',
        'course_completed','course_makeup_requested','course_makeup_scheduled','course_makeup_declined',
        'course_makeup_completed','course_makeup_due'
    ));

-- Extend the existing scoped bell, not a separate notification inbox.
ALTER TABLE public.in_app_notifications ADD COLUMN course_id uuid REFERENCES public.learning_courses(course_id),
 ADD COLUMN course_event_key text,
 ADD CONSTRAINT course_notification_metadata CHECK (
  (event_type LIKE 'course\_%' ESCAPE '\' AND course_id IS NOT NULL AND course_event_key IS NOT NULL)
  OR (event_type NOT LIKE 'course\_%' ESCAPE '\' AND course_id IS NULL AND course_event_key IS NULL));
CREATE UNIQUE INDEX course_notification_once ON public.in_app_notifications(scope,recipient_user_id,course_event_key)
 WHERE course_event_key IS NOT NULL;

CREATE TABLE public.course_announcements(
 announcement_id uuid PRIMARY KEY,
 course_id uuid NOT NULL REFERENCES public.learning_courses(course_id),
 scope text NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX course_announcement_list ON public.course_announcements(course_id,scope,published_at DESC,announcement_id);
CREATE TABLE public.course_assignment_deadlines(
 activity_id uuid NOT NULL REFERENCES public.course_activities(activity_id),
 scope text NOT NULL,
 due_at timestamptz NOT NULL CHECK(isfinite(due_at)),
 PRIMARY KEY(activity_id,scope)
);
CREATE INDEX course_deadline_scan ON public.course_assignment_deadlines(scope,due_at,activity_id);
ALTER TABLE public.course_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_assignment_deadlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_announcements,public.course_assignment_deadlines FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_notification_eligible(p_course uuid,p_scope text,p_learner bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM public.learning_courses c JOIN public.course_enrolments e USING(course_id)
 JOIN public.users u ON u.id=e.learner_id
 WHERE c.course_id=p_course AND c.status='published' AND c.publication_scope=p_scope
 AND e.scope=p_scope AND e.learner_id=p_learner AND u.account_status='active'
 AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor')
 AND public.course_visible(e.learner_id,c.tutor_id))
$$;

CREATE FUNCTION public.course_emit_notification(p_course uuid,p_scope text,p_recipient bigint,p_event text,p_key text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type,course_id,course_event_key)
 VALUES(gen_random_uuid(),p_recipient,p_scope,p_event,p_course,p_key)
 ON CONFLICT(scope,recipient_user_id,course_event_key) WHERE course_event_key IS NOT NULL DO NOTHING
$$;

-- Transactional delivery: only actual committed grades, awards and makeup transitions.
CREATE FUNCTION public.course_notification_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ev text; k text; recipient bigint;
BEGIN
 IF NOT public.course_notification_eligible(NEW.course_id,NEW.scope,NEW.learner_id) THEN RETURN NEW; END IF;
 recipient:=NEW.learner_id;
 IF TG_TABLE_NAME='course_submissions' THEN
   IF NEW.state=OLD.state OR NEW.state NOT IN ('graded','revise') THEN RETURN NEW; END IF;
   ev:=CASE WHEN NEW.state='graded' THEN 'course_grade_published' ELSE 'course_revision_requested' END;
   k:=ev||':'||NEW.submission_id;
 ELSIF TG_TABLE_NAME='course_certificates' THEN
   ev:='course_completed'; k:=ev||':'||NEW.certificate_id;
 ELSIF TG_TABLE_NAME='course_makeups' THEN
   IF TG_OP='INSERT' THEN
     IF NEW.state<>'requested' THEN RETURN NEW; END IF;
     SELECT tutor_id INTO recipient FROM public.learning_courses WHERE course_id=NEW.course_id;
     ev:='course_makeup_requested'; k:=ev||':'||NEW.request_id;
   ELSE
     IF (NEW.state,NEW.starts_at,NEW.minutes,NEW.instructor_note) IS NOT DISTINCT FROM
        (OLD.state,OLD.starts_at,OLD.minutes,OLD.instructor_note) OR NEW.state='requested' THEN RETURN NEW; END IF;
     ev:='course_makeup_'||NEW.state; k:=ev||':'||NEW.request_id||':'||NEW.version;
   END IF;
 ELSE RETURN NEW;
 END IF;
 PERFORM public.course_emit_notification(NEW.course_id,NEW.scope,recipient,ev,k);
 RETURN NEW;
END;
$$;
CREATE TRIGGER course_notify_grade AFTER UPDATE OF state ON public.course_submissions
 FOR EACH ROW EXECUTE FUNCTION public.course_notification_transition();
CREATE TRIGGER course_notify_completion AFTER INSERT ON public.course_certificates
 FOR EACH ROW EXECUTE FUNCTION public.course_notification_transition();
CREATE TRIGGER course_notify_makeup AFTER INSERT OR UPDATE OF state,starts_at,minutes,instructor_note ON public.course_makeups
 FOR EACH ROW EXECUTE FUNCTION public.course_notification_transition();

CREATE FUNCTION public.course_notices(p_actor bigint,p_course uuid,p_scope text,p_action text,
 p_id uuid,p_title text,p_body text,p_due timestamptz,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE; a public.course_announcements%ROWTYPE; items jsonb; tasks jsonb;
BEGIN
 c:=public.course_readable(p_actor,p_course,p_scope,true);
 IF p_action='list' THEN
   IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid offset' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.announcement_id,'title',q.title,'body',q.body,
    'publishedAt',q.published_at) ORDER BY q.published_at DESC,q.announcement_id),'[]'::jsonb) INTO items
   FROM (SELECT * FROM public.course_announcements WHERE course_id=p_course AND scope=p_scope
    ORDER BY published_at DESC,announcement_id LIMIT 11 OFFSET p_offset) q;
   SELECT coalesce(jsonb_agg(jsonb_build_object('activityId',act.activity_id,'lessonId',act.lesson_id,
    'title',act.title,'lesson',l.title,'kind',act.kind,'dueAt',d.due_at) ORDER BY d.due_at NULLS LAST,l.title,act.title,act.activity_id),'[]'::jsonb) INTO tasks
   FROM public.course_activities act JOIN public.course_lessons l USING(lesson_id)
   LEFT JOIN public.course_assignment_deadlines d ON d.activity_id=act.activity_id AND d.scope=p_scope
   WHERE act.course_id=p_course AND act.kind<>'quiz' AND (c.tutor_id=p_actor OR d.due_at IS NOT NULL);
   RETURN jsonb_build_object('announcements',items-10,'more',jsonb_array_length(items)>10,'assignments',tasks);
 END IF;
 IF c.tutor_id<>p_actor THEN RAISE EXCEPTION 'Owner only' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL THEN RAISE EXCEPTION 'Invalid ID' USING ERRCODE='22023'; END IF;
 IF p_action='publish' THEN
   IF p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 150 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 4000
   THEN RAISE EXCEPTION 'Invalid announcement' USING ERRCODE='22023'; END IF;
   -- Serializes publication/deduplication and daily limit per course.
   PERFORM pg_advisory_xact_lock(hashtextextended('course-announcement:'||p_course,0));
   SELECT * INTO a FROM public.course_announcements WHERE announcement_id=p_id;
   IF FOUND THEN
     IF (a.course_id,a.scope,a.title,a.body) IS DISTINCT FROM (p_course,p_scope,btrim(p_title),btrim(p_body))
     THEN RAISE EXCEPTION 'Changed request' USING ERRCODE='P0409'; END IF;
     RETURN jsonb_build_object('saved',true);
   END IF;
   IF (SELECT count(*) FROM public.course_announcements WHERE course_id=p_course AND scope=p_scope
        AND published_at>clock_timestamp()-interval '24 hours')>=20
   THEN RAISE EXCEPTION 'Announcement limit reached' USING ERRCODE='P0429'; END IF;
   INSERT INTO public.course_announcements(announcement_id,course_id,scope,title,body)
    VALUES(p_id,p_course,p_scope,btrim(p_title),btrim(p_body));
   INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type,course_id,course_event_key)
    SELECT gen_random_uuid(),e.learner_id,p_scope,'course_announcement',p_course,'course_announcement:'||p_id
    FROM public.course_enrolments e WHERE e.course_id=p_course AND e.scope=p_scope
     AND public.course_notification_eligible(p_course,p_scope,e.learner_id)
    ON CONFLICT(scope,recipient_user_id,course_event_key) WHERE course_event_key IS NOT NULL DO NOTHING;
 ELSIF p_action='deadline' THEN
   IF p_due IS NOT NULL AND (NOT isfinite(p_due) OR p_due<=clock_timestamp() OR p_due>clock_timestamp()+interval '365 days')
   THEN RAISE EXCEPTION 'Invalid deadline' USING ERRCODE='22023'; END IF;
   PERFORM 1 FROM public.course_activities WHERE activity_id=p_id AND course_id=p_course AND lesson_id IS NOT NULL AND kind<>'quiz' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Assignment missing' USING ERRCODE='P0404'; END IF;
   IF p_due IS NULL THEN DELETE FROM public.course_assignment_deadlines WHERE activity_id=p_id AND scope=p_scope;
   ELSE INSERT INTO public.course_assignment_deadlines(activity_id,scope,due_at) VALUES(p_id,p_scope,p_due)
     ON CONFLICT(activity_id,scope) DO UPDATE SET due_at=EXCLUDED.due_at;
   END IF;
 ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('saved',true);
END;
$$;

-- One reminder per learner and distinct deadline; no overdue or retired task spam.
-- Makeups are personal appointments, not duplicate meeting jobs.
CREATE FUNCTION public.course_due_notifications(p_scope text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE n integer; t timestamptz:=clock_timestamp();
BEGIN
 IF p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE='22023'; END IF;
 WITH candidates AS (
  SELECT a.course_id,e.learner_id recipient,'course_assignment_due'::text event,
    'course_assignment_due:'||a.activity_id||':'||extract(epoch FROM d.due_at)::text AS k,d.due_at due
  FROM public.course_assignment_deadlines d JOIN public.course_activities a USING(activity_id)
  JOIN public.learning_courses c USING(course_id)
  JOIN public.course_enrolments e ON e.course_id=a.course_id AND e.scope=d.scope
  LEFT JOIN LATERAL (SELECT s.state,s.marks FROM public.course_submissions s WHERE s.activity_id=a.activity_id
     AND s.scope=e.scope AND s.learner_id=e.learner_id ORDER BY s.attempt DESC LIMIT 1) s ON true
  WHERE d.scope=p_scope AND d.due_at>t AND d.due_at<=t+interval '24 hours' AND a.lesson_id IS NOT NULL
   AND a.kind<>'quiz' AND (s.state IS NULL OR s.state='revise' OR (s.state='graded' AND s.marks*100<c.manual_pass_percent*a.points))
   AND NOT EXISTS(SELECT 1 FROM public.course_certificates cert WHERE cert.course_id=a.course_id AND cert.scope=p_scope AND cert.learner_id=e.learner_id)
   AND public.course_notification_eligible(a.course_id,p_scope,e.learner_id)
  UNION ALL
  SELECT k.course_id,r.recipient,'course_makeup_due','course_makeup_due:'||k.request_id||':'||extract(epoch FROM k.starts_at)::text,k.starts_at
  FROM public.course_makeups k JOIN public.learning_courses c USING(course_id)
  CROSS JOIN LATERAL (VALUES(k.learner_id),(c.tutor_id)) r(recipient)
  WHERE k.scope=p_scope AND k.state='scheduled' AND k.starts_at>t AND k.starts_at<=t+interval '1 hour'
    AND public.course_notification_eligible(k.course_id,p_scope,k.learner_id)
 ), batch AS (
  SELECT * FROM candidates c WHERE NOT EXISTS(SELECT 1 FROM public.in_app_notifications n
   WHERE n.scope=p_scope AND n.recipient_user_id=c.recipient AND n.course_event_key=c.k)
  ORDER BY due,k,recipient LIMIT 500
 )
 INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type,course_id,course_event_key)
 SELECT gen_random_uuid(),recipient,p_scope,event,course_id,k FROM batch
 ON CONFLICT(scope,recipient_user_id,course_event_key) WHERE course_event_key IS NOT NULL DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_object('queued',n);
END;
$$;

REVOKE ALL ON FUNCTION public.course_notification_eligible(uuid,text,bigint),public.course_emit_notification(uuid,text,bigint,text,text),
 public.course_notification_transition(),public.course_notices(bigint,uuid,text,text,uuid,text,text,timestamptz,integer),
 public.course_due_notifications(text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_notices(bigint,uuid,text,text,uuid,text,text,timestamptz,integer),
 public.course_due_notifications(text) TO tulinkup_backend;
COMMIT;

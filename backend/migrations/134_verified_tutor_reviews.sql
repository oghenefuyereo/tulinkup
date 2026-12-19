BEGIN;
SET LOCAL lock_timeout='5s';

-- Legacy reviews were not linked to completed sessions. Preserve them without
-- treating them as verified; all new writes use this session-bound relation.
CREATE TABLE public.verified_tutor_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL CHECK(length(scope) BETWEEN 1 AND 300),
 student_id bigint NOT NULL REFERENCES public.users(id),
 tutor_id bigint NOT NULL REFERENCES public.users(id),
 session_type text NOT NULL CHECK(session_type IN ('one_on_one','group')),
 session_id bigint NOT NULL CHECK(session_id>0),
 rating smallint NOT NULL CHECK(rating BETWEEN 1 AND 5),
 comment text NOT NULL CHECK(length(btrim(comment)) BETWEEN 1 AND 800),
 reply text CHECK(length(btrim(reply)) BETWEEN 1 AND 800),
 hidden boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(student_id<>tutor_id),
 UNIQUE(scope,student_id,session_type,session_id)
);
CREATE INDEX verified_tutor_reviews_public ON public.verified_tutor_reviews(scope,tutor_id,created_at DESC,id DESC) WHERE NOT hidden;
CREATE TABLE public.verified_tutor_review_reports(
 review_id uuid NOT NULL REFERENCES public.verified_tutor_reviews(id),
 reporter_id bigint NOT NULL REFERENCES public.users(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 800),
 created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,
 PRIMARY KEY(review_id,reporter_id)
);
CREATE INDEX verified_tutor_review_reports_open ON public.verified_tutor_review_reports(review_id) WHERE resolved_at IS NULL;
CREATE TABLE public.verified_tutor_review_moderation(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 review_id uuid NOT NULL REFERENCES public.verified_tutor_reviews(id),
 admin_id bigint NOT NULL REFERENCES public.users(id),
 action text NOT NULL CHECK(action IN ('hide','restore','dismiss')),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 800),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.verified_tutor_review_reminders(
 scope text NOT NULL, student_id bigint NOT NULL REFERENCES public.users(id),
 session_type text NOT NULL CHECK(session_type IN ('one_on_one','group')),
 session_id bigint NOT NULL CHECK(session_id>0),
 PRIMARY KEY(scope,student_id,session_type,session_id)
);
ALTER TABLE public.verified_tutor_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verified_tutor_review_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verified_tutor_review_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verified_tutor_review_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.verified_tutor_reviews,public.verified_tutor_review_reports,
 public.verified_tutor_review_moderation,public.verified_tutor_review_reminders FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Retain every prior notification type, extending its check without rewriting history.
DO $$
DECLARE old_expr text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT old_expr FROM pg_constraint
 WHERE conrelid='public.in_app_notifications'::regclass AND conname='in_app_notifications_event_type_check';
 EXECUTE 'ALTER TABLE public.in_app_notifications DROP CONSTRAINT in_app_notifications_event_type_check, ADD CONSTRAINT in_app_notifications_event_type_check CHECK (('||old_expr||') OR event_type IN (''tutor_review_booking_reminder'',''tutor_review_group_reminder''))';
END $$;

CREATE FUNCTION public.verified_review_eligible(p_student bigint,p_scope text,p_kind text,p_session bigint)
RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT t.tutor_id FROM (
  SELECT b.tutor_id FROM public.bookings b
   WHERE p_kind='one_on_one' AND b.id=p_session AND b.student_id=p_student AND b.status='completed'
    AND (b.booking_date+b.booking_time) AT TIME ZONE 'America/Toronto' <= now()
  UNION ALL
  SELECT g.tutor_id FROM public.group_classes g JOIN public.group_class_enrollments e ON e.class_id=g.id
   WHERE p_kind='group' AND g.id=p_session AND e.student_id=p_student AND g.status='completed'
    AND g.scheduled_at<=now() AND e.enrollment_status IN ('confirmed','attended')
    AND (e.enrollment_status='attended' OR EXISTS(
      SELECT 1 FROM public.session_attendance_rooms r JOIN public.session_attendance a USING(room_name)
      WHERE r.scope=p_scope AND r.session_type='group' AND r.session_reference_id=g.id AND a.user_id=p_student))
 ) t
 JOIN public.users s ON s.id=p_student AND s.role='student' AND s.account_status='active'
 JOIN public.users u ON u.id=t.tutor_id AND u.role='tutor' AND u.account_status='active'
 JOIN public.tutor_profiles tp ON tp.user_id=t.tutor_id AND tp.approval_status='approved'
 WHERE t.tutor_id<>p_student LIMIT 1;
$$;

CREATE FUNCTION public.verified_review_stats(p_scope text,p_tutors bigint[])
RETURNS TABLE(tutor_id bigint,rating numeric,review_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT r.tutor_id, round(avg(r.rating),1), count(*)
 FROM public.verified_tutor_reviews r
 WHERE r.scope=p_scope AND r.tutor_id=ANY(p_tutors) AND NOT r.hidden GROUP BY r.tutor_id;
$$;

CREATE FUNCTION public.verified_review_public(p_scope text,p_tutor bigint,p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('reviews',coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id DESC),'[]'::jsonb))
 FROM (SELECT r.id,r.rating,r.comment,r.reply,r.created_at,r.updated_at,r.session_type,'Verified student'::text AS student
  FROM public.verified_tutor_reviews r JOIN public.users u ON u.id=r.tutor_id
  JOIN public.tutor_profiles tp ON tp.user_id=u.id
  WHERE r.scope=p_scope AND r.tutor_id=p_tutor AND NOT r.hidden
   AND u.role='tutor' AND u.account_status='active' AND tp.approval_status='approved'
  ORDER BY r.created_at DESC,r.id DESC LIMIT 21 OFFSET greatest(0,least(p_offset,100000))) v;
$$;

CREATE FUNCTION public.verified_review_action(p_actor bigint,p_scope text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r public.verified_tutor_reviews%ROWTYPE; actor_role text; kind text; sid bigint; tid bigint; rid uuid;
 score integer; body text; page integer; mode text; items jsonb;
BEGIN
 SELECT role INTO actor_role FROM public.users WHERE id=p_actor AND account_status='active' FOR SHARE;
 IF actor_role IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 300 OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_action IN ('inspect','save') THEN
  IF actor_role<>'student' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
  kind:=p_data->>'sessionType'; sid:=(p_data->>'sessionId')::bigint;
  IF kind NOT IN ('one_on_one','group') OR kind IS NULL OR sid IS NULL OR sid<=0 THEN RAISE EXCEPTION 'Invalid session' USING ERRCODE='22023'; END IF;
  IF p_action='save' THEN
   IF kind='one_on_one' THEN PERFORM 1 FROM public.bookings WHERE id=sid AND student_id=p_actor FOR SHARE;
   ELSE PERFORM 1 FROM public.group_classes g JOIN public.group_class_enrollments e ON e.class_id=g.id WHERE g.id=sid AND e.student_id=p_actor FOR SHARE OF g,e; END IF;
  END IF;
  tid:=public.verified_review_eligible(p_actor,p_scope,kind,sid);
  IF tid IS NULL THEN RETURN jsonb_build_object('eligible',false); END IF;
  SELECT * INTO r FROM public.verified_tutor_reviews WHERE scope=p_scope AND student_id=p_actor AND session_type=kind AND session_id=sid;
  IF p_action='save' THEN
   IF jsonb_typeof(p_data->'rating') IS DISTINCT FROM 'number' OR (p_data->>'rating') !~ '^[1-5]$' THEN RAISE EXCEPTION 'Invalid rating' USING ERRCODE='22023'; END IF;
   score:=(p_data->>'rating')::integer; body:=btrim(p_data->>'comment');
   IF body IS NULL OR length(body) NOT BETWEEN 1 AND 800 THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
   INSERT INTO public.verified_tutor_reviews(scope,student_id,tutor_id,session_type,session_id,rating,comment)
    VALUES(p_scope,p_actor,tid,kind,sid,score,body)
    ON CONFLICT(scope,student_id,session_type,session_id) DO UPDATE SET rating=excluded.rating,comment=excluded.comment,
      updated_at=now() WHERE verified_tutor_reviews.tutor_id=excluded.tutor_id
    RETURNING * INTO r;
   IF NOT FOUND THEN RAISE EXCEPTION 'Session changed' USING ERRCODE='P0409'; END IF;
  END IF;
  RETURN jsonb_build_object('eligible',true,'review',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id',r.id,'rating',r.rating,'comment',r.comment,'hidden',r.hidden) END);
 END IF;
 IF p_action IN ('admin_list','hide','restore','dismiss') THEN
  IF actor_role<>'admin' OR NOT (EXISTS(SELECT 1 FROM public.admin_access WHERE user_id=p_actor AND tier='super_admin') OR coalesce('reviews.delete'=ANY(public.effective_administrator_permissions(p_actor)),false))
  THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  IF p_action='admin_list' THEN
   page:=coalesce((p_data->>'offset')::integer,0); mode:=p_data->>'filter';
   IF page NOT BETWEEN 0 AND 100000 OR mode IS NULL OR mode NOT IN ('all','reported','hidden') THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id DESC),'[]'::jsonb) INTO items FROM (
    SELECT x.id,x.rating,x.comment,x.reply,x.hidden,x.created_at,x.updated_at,x.session_type,x.tutor_id::text,u.full_name AS tutor,
     (SELECT count(*) FROM public.verified_tutor_review_reports q WHERE q.review_id=x.id AND q.resolved_at IS NULL) AS report_count,
     (SELECT coalesce(jsonb_agg(z.reason),'[]'::jsonb) FROM (SELECT reason FROM public.verified_tutor_review_reports q WHERE q.review_id=x.id AND q.resolved_at IS NULL ORDER BY created_at DESC LIMIT 10) z) AS reasons
    FROM public.verified_tutor_reviews x JOIN public.users u ON u.id=x.tutor_id WHERE x.scope=p_scope
     AND (mode='all' OR mode='hidden' AND x.hidden OR mode='reported' AND EXISTS(SELECT 1 FROM public.verified_tutor_review_reports q WHERE q.review_id=x.id AND q.resolved_at IS NULL))
    ORDER BY x.created_at DESC,x.id DESC LIMIT 21 OFFSET page
   ) v;
   RETURN jsonb_build_object('reviews',items);
  END IF;
 END IF;
 rid:=(p_data->>'reviewId')::uuid;
 SELECT * INTO r FROM public.verified_tutor_reviews WHERE id=rid AND scope=p_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='P0404'; END IF;
 body:=btrim(p_data->>'text');
 IF body IS NULL OR length(body) NOT BETWEEN 1 AND 800 THEN RAISE EXCEPTION 'Invalid text' USING ERRCODE='22023'; END IF;
 IF p_action='reply' THEN
  IF actor_role<>'tutor' OR r.tutor_id<>p_actor OR r.hidden THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
  UPDATE public.verified_tutor_reviews SET reply=body WHERE id=rid;
 ELSIF p_action='report' THEN
  IF actor_role NOT IN ('student','tutor') OR r.hidden THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
  INSERT INTO public.verified_tutor_review_reports(review_id,reporter_id,reason) VALUES(rid,p_actor,body) ON CONFLICT DO NOTHING;
 ELSIF p_action IN ('hide','restore','dismiss') THEN
  IF p_action<>'dismiss' THEN UPDATE public.verified_tutor_reviews SET hidden=(p_action='hide') WHERE id=rid; END IF;
  UPDATE public.verified_tutor_review_reports SET resolved_at=now() WHERE review_id=rid AND resolved_at IS NULL;
  INSERT INTO public.verified_tutor_review_moderation(review_id,admin_id,action,note) VALUES(rid,p_actor,p_action,body);
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';
 END IF;
 RETURN jsonb_build_object('saved',true);
END $$;

-- One in-app reminder per recent eligible session. Concurrent workers dedupe
-- via the reminder primary key; the bell insert shares the same transaction.
CREATE FUNCTION public.verified_review_due_reminders(p_scope text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.session_notification_owner WHERE singleton AND scope=p_scope) THEN RETURN 0; END IF;
 WITH candidates AS (
  SELECT b.student_id,'one_on_one'::text AS kind,b.id AS sid FROM public.bookings b
   WHERE b.status='completed' AND b.booking_date BETWEEN current_date-14 AND current_date
  UNION ALL
  SELECT e.student_id,'group',g.id FROM public.group_classes g JOIN public.group_class_enrollments e ON e.class_id=g.id
   WHERE g.status='completed' AND g.scheduled_at BETWEEN now()-interval '14 days' AND now()
 ), claimed AS (
  INSERT INTO public.verified_tutor_review_reminders(scope,student_id,session_type,session_id)
  SELECT p_scope,c.student_id,c.kind,c.sid FROM candidates c
    WHERE public.verified_review_eligible(c.student_id,p_scope,c.kind,c.sid) IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.verified_tutor_reviews r WHERE r.scope=p_scope AND r.student_id=c.student_id AND r.session_type=c.kind AND r.session_id=c.sid)
    AND NOT EXISTS(SELECT 1 FROM public.verified_tutor_review_reminders r WHERE r.scope=p_scope AND r.student_id=c.student_id AND r.session_type=c.kind AND r.session_id=c.sid)
  LIMIT 100 ON CONFLICT DO NOTHING RETURNING student_id,session_type
 )
 INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type)
 SELECT gen_random_uuid(),student_id,p_scope,CASE WHEN session_type='group' THEN 'tutor_review_group_reminder' ELSE 'tutor_review_booking_reminder' END FROM claimed;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.verified_review_eligible(bigint,text,text,bigint),public.verified_review_stats(text,bigint[]),
 public.verified_review_public(text,bigint,integer),public.verified_review_action(bigint,text,text,jsonb),
 public.verified_review_due_reminders(text) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.verified_review_stats(text,bigint[]),public.verified_review_public(text,bigint,integer),
 public.verified_review_action(bigint,text,text,jsonb),public.verified_review_due_reminders(text) TO tulinkup_backend;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

-- Preserve all existing text and IDs; keep the column non-null with an empty
-- string for ratings without writing. The 800-character cap still applies.
ALTER TABLE public.verified_tutor_reviews
 DROP CONSTRAINT verified_tutor_reviews_comment_check,
 ADD CONSTRAINT verified_tutor_reviews_comment_check CHECK(length(comment)<=800);

CREATE OR REPLACE FUNCTION public.verified_review_action(p_actor bigint,p_scope text,p_action text,p_data jsonb)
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
   score:=(p_data->>'rating')::integer;
   -- Missing comment preserves existing writing on edit; explicit empty/null clears it.
   IF p_data ? 'comment' AND jsonb_typeof(p_data->'comment') NOT IN ('string','null')
   THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
   IF length(coalesce(p_data->>'comment',''))>800 THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
   body:=regexp_replace(coalesce(p_data->>'comment',''),'^[[:space:]]+|[[:space:]]+$','','g');
   INSERT INTO public.verified_tutor_reviews(scope,student_id,tutor_id,session_type,session_id,rating,comment)
    VALUES(p_scope,p_actor,tid,kind,sid,score,body)
    ON CONFLICT(scope,student_id,session_type,session_id) DO UPDATE SET rating=excluded.rating,
      comment=CASE WHEN p_data ? 'comment' THEN excluded.comment ELSE verified_tutor_reviews.comment END,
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

-- Preserve the prior backend-only execution boundary.
REVOKE ALL ON FUNCTION public.verified_review_action(bigint,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.verified_review_action(bigint,text,text,jsonb) TO tulinkup_backend;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.institution_sessions(
 digest text PRIMARY KEY CHECK(digest ~ '^[0-9a-f]{64}$'),
 staff_id uuid NOT NULL REFERENCES public.institution_staff(id),
 purpose text NOT NULL CHECK(purpose IN ('login','session')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz NOT NULL,
 used boolean NOT NULL DEFAULT false
);
CREATE INDEX institution_session_staff ON public.institution_sessions(staff_id,created_at);
CREATE INDEX institution_session_expiry ON public.institution_sessions(expires_at);
CREATE INDEX institution_staff_address ON public.institution_staff(email);
CREATE TABLE public.institution_connections(
 application_id uuid PRIMARY KEY REFERENCES public.institution_profiles(application_id),
 scope text NOT NULL,campus_id bigint NOT NULL REFERENCES public.campus_institutions(id),
 UNIQUE(scope,campus_id)
);
CREATE TABLE public.institution_board(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),application_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 campus_id bigint NOT NULL REFERENCES public.campus_institutions(id),author uuid NOT NULL REFERENCES public.institution_staff(id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 2 AND 120),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 2 AND 1500),
 starts_at timestamptz,posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),removed_at timestamptz
);
CREATE INDEX institution_posts ON public.institution_board(application_id,posted_at DESC) WHERE removed_at IS NULL;
CREATE TABLE public.institution_reviews(
 application_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 volunteer_id uuid NOT NULL REFERENCES public.campus_volunteer_applications(application_id) ON DELETE CASCADE,
 staff_id uuid NOT NULL REFERENCES public.institution_staff(id),
 decision text NOT NULL CHECK(decision IN ('approved','declined')),PRIMARY KEY(application_id,volunteer_id)
);
CREATE TABLE public.institution_directory(
 application_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 campus_id bigint NOT NULL,student_id bigint NOT NULL,paused boolean NOT NULL,
 FOREIGN KEY(student_id,campus_id) REFERENCES public.campus_memberships(user_id,institution_id) ON DELETE CASCADE,
 PRIMARY KEY(application_id,campus_id,student_id)
);
DO $$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['institution_sessions','institution_connections','institution_board','institution_reviews','institution_directory'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend',tab);
 END LOOP;
END;
$$;

CREATE FUNCTION public.institution_close_sessions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='institution_staff' THEN
  DELETE FROM public.institution_sessions WHERE staff_id=NEW.id;
 ELSIF NEW.status<>'active' THEN
  DELETE FROM public.institution_sessions WHERE staff_id IN (SELECT id FROM public.institution_staff WHERE application_id=NEW.application_id);
  IF NEW.status='deactivated' THEN DELETE FROM public.institution_connections WHERE application_id=NEW.application_id; END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER school_revoke AFTER UPDATE OF revoked_at,accepted_at,email ON public.institution_staff FOR EACH ROW EXECUTE FUNCTION public.institution_close_sessions();
CREATE TRIGGER school_pause AFTER UPDATE OF status ON public.institution_profiles FOR EACH ROW EXECUTE FUNCTION public.institution_close_sessions();

CREATE FUNCTION public.institution_matches(aid uuid,cid bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM public.institution_profiles p JOIN public.campus_institution_domains d
 ON (d.domain=p.domain OR right(d.domain,length(p.domain)+1)='.'||p.domain)
 JOIN public.campus_institutions i ON i.id=d.institution_id
 WHERE p.application_id=aid AND p.status='active' AND i.id=cid AND i.enabled AND d.enabled)
$$;
CREATE FUNCTION public.institution_link(origin text,actor bigint,ver integer,proof text,aid uuid,op text,cid bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; current_id bigint;
BEGIN
 IF public.administrator_governor(actor,ver,proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 PERFORM FROM public.institution_profiles WHERE application_id=aid AND scope=origin AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 IF op='link' AND public.institution_matches(aid,cid) THEN
  BEGIN
   INSERT INTO public.institution_connections VALUES(aid,origin,cid);
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Already linked' USING ERRCODE='P0409'; END;
 ELSIF op='unlink' THEN
  DELETE FROM public.institution_connections WHERE application_id=aid AND campus_id=cid AND scope=origin;
  IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
  UPDATE public.institution_board SET removed_at=clock_timestamp() WHERE application_id=aid AND removed_at IS NULL;
  DELETE FROM public.institution_reviews WHERE application_id=aid;
  DELETE FROM public.institution_sessions WHERE staff_id IN (SELECT id FROM public.institution_staff WHERE application_id=aid);
 ELSIF op IS DISTINCT FROM 'options' THEN RAISE EXCEPTION 'No match' USING ERRCODE='P0409'; END IF;
 IF op<>'options' THEN
  INSERT INTO public.institution_onboarding_events(application_id,actor_id,operation,reason) VALUES(aid,actor,op,cid::text);
 END IF;
 SELECT campus_id INTO current_id FROM public.institution_connections WHERE application_id=aid;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id::text,'name',i.name) ORDER BY i.name),'[]') INTO result
 FROM public.campus_institutions i WHERE i.id=current_id OR public.institution_matches(aid,i.id);
 RETURN jsonb_build_object('campus',current_id::text,'options',result);
END;
$$;

CREATE FUNCTION public.institution_feed(origin text,student bigint) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.posted_at DESC),'[]')) FROM (
 SELECT b.id,b.title,b.body,b.starts_at,b.posted_at,p.display_name FROM public.institution_board b
 JOIN public.institution_connections c USING(application_id,campus_id)
 JOIN public.institution_profiles p USING(application_id)
 JOIN public.campus_memberships m ON m.institution_id=c.campus_id AND m.user_id=student
 JOIN public.users u ON u.id=student
 WHERE c.scope=origin AND p.scope=origin AND public.institution_matches(p.application_id,c.campus_id)
 AND u.role='student' AND u.account_status='active' AND u.email_verified_at IS NOT NULL
 AND m.status='active' AND m.affiliation_type='student' AND b.removed_at IS NULL
 AND (b.starts_at IS NULL OR b.starts_at>clock_timestamp())
 AND NOT EXISTS(SELECT FROM public.institution_directory x WHERE x.application_id=p.application_id AND x.campus_id=c.campus_id AND x.student_id=student AND x.paused)
 ORDER BY b.posted_at DESC LIMIT 30) q
$$;
CREATE FUNCTION public.institution_review_label(origin text,vid uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT r.decision FROM public.institution_reviews r JOIN public.institution_connections c USING(application_id)
 JOIN public.campus_volunteer_applications v ON v.application_id=vid AND v.institution_id=c.campus_id
 WHERE c.scope=origin AND r.volunteer_id=vid AND public.institution_matches(c.application_id,c.campus_id)
$$;

CREATE FUNCTION public.institution_portal(origin text,op text,proof text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 s public.institution_staff%ROWTYPE; p public.institution_profiles%ROWTYPE; aid uuid; cid bigint; sid uuid;
 obj uuid; person bigint; rows_json jsonb; result jsonb; stamp timestamptz:=clock_timestamp();
 pos integer:=coalesce((data->>'offset')::integer,0); event_time timestamptz;
BEGIN
 IF origin IS NULL OR op IS NULL OR pos NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Bad input' USING ERRCODE='22023'; END IF;
 IF op='request' THEN
  DELETE FROM public.institution_sessions WHERE expires_at<stamp-interval '1 hour';
  SELECT t.id,t.application_id INTO sid,aid FROM public.institution_staff t JOIN public.institution_profiles f USING(application_id)
   WHERE f.scope=origin AND f.domain=data->>'domain' AND t.email=data->>'email' AND f.status='active'
   AND t.accepted_at IS NOT NULL AND t.revoked_at IS NULL;
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
 ELSE
  SELECT t.id,t.application_id INTO sid,aid FROM public.institution_sessions k JOIN public.institution_staff t ON t.id=k.staff_id
   WHERE k.digest=proof AND k.purpose=CASE WHEN op='exchange' THEN 'login' ELSE 'session' END
   AND NOT k.used AND k.expires_at>stamp;
 END IF;
 SELECT * INTO p FROM public.institution_profiles WHERE application_id=aid AND scope=origin AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT public.institution_staff_active(origin,aid,sid) THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM public.institution_staff WHERE id=sid FOR SHARE;
 IF op='request' THEN
  IF EXISTS(SELECT FROM public.institution_sessions WHERE staff_id=sid AND purpose='login' AND created_at>stamp-interval '1 minute')
    OR (SELECT count(*) FROM public.institution_sessions WHERE staff_id=sid AND purpose='login' AND created_at>stamp-interval '1 hour')>=5
    THEN RETURN '{}'::jsonb; END IF;
  INSERT INTO public.institution_sessions(digest,staff_id,purpose,expires_at) VALUES(proof,sid,'login',stamp+interval '10 minutes');
  RETURN jsonb_build_object('to',s.email);
 END IF;
 PERFORM FROM public.institution_sessions WHERE digest=proof AND staff_id=sid AND NOT used AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Expired' USING ERRCODE='42501'; END IF;
 IF op='exchange' THEN
  UPDATE public.institution_sessions SET used=true WHERE staff_id=sid AND purpose='login';
  INSERT INTO public.institution_sessions(digest,staff_id,purpose,expires_at) VALUES(data->>'next',sid,'session',stamp+interval '1 hour');
  INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation) VALUES(aid,sid,'signin');
  RETURN '{}'::jsonb;
 ELSIF op='logout' THEN
  DELETE FROM public.institution_sessions WHERE digest=proof;
  RETURN '{}'::jsonb;
 END IF;
 SELECT campus_id INTO cid FROM public.institution_connections WHERE application_id=aid AND scope=origin;
 IF NOT public.institution_matches(aid,cid) THEN cid:=NULL; END IF;
 IF op='overview' THEN
  RETURN jsonb_build_object('name',p.display_name,'summary',p.summary,'color',p.color,'logo',p.logo,'domain',p.domain,
   'primary',s.is_primary,'email',s.email,'version',p.version,'campus',(SELECT name FROM public.campus_institutions WHERE id=cid),
   'students',(SELECT count(*) FROM public.campus_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.institution_id=cid AND m.status='active' AND m.affiliation_type='student' AND u.account_status='active' AND u.role='student'),
   'pending',(SELECT count(*) FROM public.campus_volunteer_applications WHERE institution_id=cid AND status='pending'),
   'completed',(SELECT count(*) FROM public.campus_volunteer_bookings WHERE institution_id=cid AND status='completed' AND starts_at>=stamp-interval '30 days'),
   'hours',(SELECT round(coalesce(sum(duration_minutes),0)/60.0,1) FROM public.campus_volunteer_bookings WHERE institution_id=cid AND status='completed' AND starts_at>=stamp-interval '30 days'),
   'upcoming',(SELECT count(*) FROM public.campus_volunteer_bookings WHERE institution_id=cid AND status='accepted' AND starts_at>=stamp),
   'staff',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'email',t.email,'primary',t.is_primary,'accepted',t.accepted_at,'expires',t.expires_at) ORDER BY t.is_primary DESC,t.email),'[]') FROM public.institution_staff t WHERE t.application_id=aid AND t.revoked_at IS NULL AND s.is_primary));
 END IF;
 IF op IN ('invite','revoke','profile') THEN
  IF NOT s.is_primary THEN RAISE EXCEPTION 'Primary required' USING ERRCODE='42501'; END IF;
  IF op='profile' THEN
   IF p.version IS DISTINCT FROM (data->>'version')::integer OR coalesce(length(btrim(data->>'summary')),0) NOT BETWEEN 10 AND 1200
    OR coalesce(data->>'color','') !~ '^#[0-9a-fA-F]{6}$' THEN RAISE EXCEPTION 'Stale' USING ERRCODE='P0409'; END IF;
   UPDATE public.institution_profiles SET summary=btrim(data->>'summary'),color=data->>'color',version=version+1,updated_at=stamp WHERE application_id=aid;
  ELSIF op='revoke' THEN
   obj:=(data->>'id')::uuid;
   UPDATE public.institution_staff SET revoked_at=stamp,digest=NULL,expires_at=NULL WHERE application_id=aid AND id=obj AND revoked_at IS NULL AND NOT is_primary;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  ELSE
   IF split_part(data->>'email','@',2) IS DISTINCT FROM p.domain OR s.email=data->>'email' THEN RAISE EXCEPTION 'Domain' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT FROM public.institution_staff WHERE application_id=aid AND email=data->>'email' AND invited_at>stamp-interval '60 seconds')
    OR (SELECT count(*) FROM public.institution_onboarding_events WHERE application_id=aid AND operation IN ('invite','staff') AND created_at>stamp-interval '1 hour')>=12
    THEN RAISE EXCEPTION 'Wait' USING ERRCODE='P0429'; END IF;
   IF (SELECT count(*) FROM public.institution_staff WHERE application_id=aid AND revoked_at IS NULL AND email<>data->>'email')>=20 THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0409'; END IF;
   INSERT INTO public.institution_staff AS t(application_id,email,is_primary,digest,expires_at)
    VALUES(aid,data->>'email',false,data->>'digest',stamp+interval '48 hours')
    ON CONFLICT(application_id,email) DO UPDATE SET invited_at=stamp,accepted_at=NULL,revoked_at=NULL,digest=excluded.digest,expires_at=excluded.expires_at
     WHERE NOT t.is_primary AND (t.accepted_at IS NULL OR t.revoked_at IS NOT NULL) RETURNING id INTO obj;
   IF NOT FOUND THEN RAISE EXCEPTION 'Duplicate' USING ERRCODE='P0409'; END IF;
  END IF;
  IF op<>'profile' THEN UPDATE public.institution_profiles SET version=version+1,updated_at=stamp WHERE application_id=aid; END IF;
 ELSE
  IF cid IS NULL THEN RAISE EXCEPTION 'Campus required' USING ERRCODE='P0409'; END IF;
  IF op='students' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') INTO rows_json FROM (
    SELECT u.id::text,m.verified_at,u.full_name,coalesce(d.paused,false) AS paused
     FROM public.campus_memberships m JOIN public.users u ON u.id=m.user_id
     LEFT JOIN public.institution_directory d ON d.student_id=m.user_id AND d.application_id=aid AND d.campus_id=cid
     WHERE m.institution_id=cid AND m.status='active' AND m.affiliation_type='student' AND u.role='student' AND u.account_status='active'
     ORDER BY u.full_name,u.id LIMIT 21 OFFSET pos) q;
  ELSIF op='updates' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') INTO rows_json FROM (
    SELECT id,title,body,starts_at,posted_at FROM public.institution_board WHERE application_id=aid AND campus_id=cid AND removed_at IS NULL ORDER BY posted_at DESC,id LIMIT 21 OFFSET pos) q;
  ELSIF op='tutors' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') INTO rows_json FROM (
    SELECT v.application_id AS id,u.full_name,v.topic_name,v.experience_summary,r.decision
    FROM public.campus_volunteer_applications v JOIN public.users u ON u.id=v.user_id
    JOIN public.campus_memberships m ON m.user_id=v.user_id AND m.institution_id=v.institution_id
    LEFT JOIN public.institution_reviews r ON r.application_id=aid AND r.volunteer_id=v.application_id
    WHERE v.institution_id=cid AND v.status='pending' AND m.status='active' AND m.affiliation_type='student' AND u.account_status='active' AND u.role='student'
    ORDER BY v.submitted_at,v.application_id LIMIT 21 OFFSET pos) q;
  ELSIF op='sessions' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]') INTO rows_json FROM (
    SELECT booking_id AS id,topic_name,status,starts_at,duration_minutes FROM public.campus_volunteer_bookings WHERE institution_id=cid ORDER BY starts_at DESC,booking_id LIMIT 21 OFFSET pos) q;
  ELSIF op='pause' THEN
   person:=(data->>'student')::bigint;
   PERFORM FROM public.campus_memberships WHERE institution_id=cid AND user_id=person AND status='active' AND affiliation_type='student' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
   INSERT INTO public.institution_directory VALUES(aid,cid,person,(data->>'paused')::boolean)
    ON CONFLICT(application_id,campus_id,student_id) DO UPDATE SET paused=excluded.paused;
  ELSIF op='publish' THEN
   event_time:=(data->>'starts')::timestamptz;
   IF event_time IS NOT NULL AND (NOT isfinite(event_time) OR event_time<=stamp OR event_time>stamp+interval '365 days') THEN RAISE EXCEPTION 'Time' USING ERRCODE='22023'; END IF;
   INSERT INTO public.institution_board(application_id,campus_id,author,title,body,starts_at) VALUES(aid,cid,sid,data->>'title',data->>'body',event_time) RETURNING id INTO obj;
  ELSIF op='remove' THEN
   obj:=(data->>'id')::uuid;
   UPDATE public.institution_board SET removed_at=stamp WHERE id=obj AND application_id=aid AND campus_id=cid AND removed_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  ELSIF op='review' THEN
   obj:=(data->>'id')::uuid;
   PERFORM FROM public.campus_volunteer_applications v JOIN public.campus_memberships m ON m.user_id=v.user_id AND m.institution_id=v.institution_id
    JOIN public.users u ON u.id=v.user_id WHERE v.application_id=obj AND v.institution_id=cid AND v.status='pending' AND u.account_status='active' AND u.role='student'
    AND m.status='active' AND m.affiliation_type='student' FOR SHARE OF v,m,u;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
   INSERT INTO public.institution_reviews VALUES(aid,obj,sid,data->>'decision') ON CONFLICT DO NOTHING;
   IF NOT FOUND THEN RAISE EXCEPTION 'Reviewed' USING ERRCODE='P0409'; END IF;
  ELSE RAISE EXCEPTION 'Bad operation' USING ERRCODE='22023'; END IF;
 END IF;
 IF rows_json IS NOT NULL THEN RETURN jsonb_build_object('items',rows_json-20,'more',jsonb_array_length(rows_json)>20); END IF;
 INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation,reason) VALUES(aid,sid,op,coalesce(obj::text,person::text));
 RETURN jsonb_build_object('saved',true);
END;
$$;
REVOKE ALL ON FUNCTION public.institution_close_sessions(),public.institution_matches(uuid,bigint),public.institution_link(text,bigint,integer,text,uuid,text,bigint),
 public.institution_feed(text,bigint),public.institution_review_label(text,uuid),public.institution_portal(text,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.institution_link(text,bigint,integer,text,uuid,text,bigint),public.institution_feed(text,bigint),
 public.institution_review_label(text,uuid),public.institution_portal(text,text,text,jsonb) TO tulinkup_backend;
COMMIT;

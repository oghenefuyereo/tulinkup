BEGIN;
SET LOCAL lock_timeout='5s';
-- Invalidate pre-MFA sessions and links, without affecting personal accounts.
ALTER TABLE public.institution_sessions DROP CONSTRAINT institution_sessions_purpose_check,
 ADD CHECK (purpose IN ('login','session','factor')),
 ADD COLUMN factor_data jsonb, ADD COLUMN tries integer NOT NULL DEFAULT 0;
DELETE FROM public.institution_sessions;
CREATE TABLE public.institution_credentials(
 staff_id uuid PRIMARY KEY REFERENCES public.institution_staff(id) ON DELETE CASCADE,
 pw text CHECK(pw IS NULL OR pw ~ '^s1:[0-9a-f]{32}:[0-9a-f]{128}$'),
 sealed text NOT NULL CHECK(length(sealed) BETWEEN 50 AND 512),
 backup text NOT NULL CHECK(backup ~ '^[0-9a-f]{64}$'),
 last_step bigint NOT NULL
);
ALTER TABLE public.institution_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.institution_credentials FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
CREATE FUNCTION public.institution_forget_credentials() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.email IS DISTINCT FROM OLD.email OR NEW.accepted_at IS NULL OR NEW.revoked_at IS NOT NULL THEN
  DELETE FROM public.institution_credentials WHERE staff_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.institution_forget_credentials() FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
CREATE TRIGGER school_forget AFTER UPDATE OF email,accepted_at,revoked_at ON public.institution_staff
 FOR EACH ROW EXECUTE FUNCTION public.institution_forget_credentials();

CREATE FUNCTION public.institution_auth(sc text,act text,proof text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 sid uuid; aid uuid; c public.institution_credentials%ROWTYPE; k public.institution_sessions%ROWTYPE;
 step_no bigint; setup boolean; now_at timestamptz:=clock_timestamp(); ctx jsonb;
BEGIN
 IF coalesce(length(sc),0)<8 OR act IS NULL THEN RAISE EXCEPTION 'Invalid' USING ERRCODE='22023';END IF;
 IF act IN ('lookup','password') THEN
  IF act='lookup' AND (NOT public.hiring_limit(sc,'school-pw:'||proof,12) OR NOT public.hiring_limit(sc,'school-source:'||(d->>'source'),120)) THEN RETURN '{"limited":true}';END IF;
  SELECT t.id,t.application_id INTO sid,aid FROM public.institution_staff t JOIN public.institution_profiles f USING(application_id)
   WHERE f.scope=sc AND f.status='active' AND t.revoked_at IS NULL AND t.accepted_at IS NOT NULL
    AND t.email=d->>'email' AND (f.domain=nullif(d->>'domain','') OR (coalesce(d->>'domain','')='' AND NOT EXISTS(
      SELECT FROM public.institution_staff t2 JOIN public.institution_profiles f2 USING(application_id)
       WHERE t2.email=t.email AND t2.id<>t.id AND f2.scope=f.scope AND f2.status='active'
        AND t2.accepted_at IS NOT NULL AND t2.revoked_at IS NULL)));
  IF act='lookup' THEN
   RETURN jsonb_build_object('pw',(SELECT pw FROM public.institution_credentials WHERE staff_id=sid));
  END IF;
 ELSE
  SELECT s.id,s.application_id INTO sid,aid FROM public.institution_sessions a JOIN public.institution_staff s ON s.id=a.staff_id
   WHERE a.digest=proof AND a.expires_at>now_at AND
    ((act IN ('link','begin') AND a.purpose='login' AND NOT a.used) OR
     (act IN ('attempt','finish') AND a.purpose='factor' AND a.used));
 END IF;
 PERFORM FROM public.institution_profiles WHERE application_id=aid AND scope=sc AND status='active' FOR UPDATE;
 IF NOT FOUND OR NOT public.institution_staff_active(sc,aid,sid) THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.institution_credentials WHERE staff_id=sid FOR UPDATE;
 IF act<>'password' THEN
  SELECT * INTO k FROM public.institution_sessions WHERE digest=proof AND staff_id=sid AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expired' USING ERRCODE='42501';END IF;
 END IF;
 IF act='link' THEN
  IF k.used OR k.purpose<>'login' THEN RAISE EXCEPTION 'Expired' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('staff',sid,'setup',c.staff_id IS NULL);
 END IF;
 IF act IN ('begin','password') THEN
  setup:=false;
  IF act='begin' THEN
   IF k.used OR k.purpose<>'login' OR (d->>'staff')::uuid IS DISTINCT FROM sid THEN RAISE EXCEPTION 'Invalid link' USING ERRCODE='42501';END IF;
   IF d->>'backup' IS NOT NULL AND (c.backup IS DISTINCT FROM d->>'backup' OR c.staff_id IS NULL) THEN RAISE EXCEPTION 'Recovery' USING ERRCODE='42501';END IF;
   setup:=c.staff_id IS NULL OR d->>'backup' IS NOT NULL;
   IF setup AND (d->>'sealed' IS NULL OR d->>'newBackup' IS NULL) THEN RAISE EXCEPTION 'Setup' USING ERRCODE='42501';END IF;
   UPDATE public.institution_sessions SET used=true WHERE staff_id=sid AND purpose='login';
  ELSIF c.pw IS NULL OR c.pw IS DISTINCT FROM d->>'pw' THEN RAISE EXCEPTION 'Password' USING ERRCODE='42501';
  END IF;
  ctx:=jsonb_build_object('setup',setup,'pw',CASE WHEN act='begin' THEN d->>'pw' END,
    'sealed',CASE WHEN setup THEN d->>'sealed' END,'backup',CASE WHEN setup THEN d->>'newBackup' END);
  DELETE FROM public.institution_sessions WHERE staff_id=sid AND purpose='factor';
  INSERT INTO public.institution_sessions(digest,staff_id,purpose,used,expires_at,factor_data)
   VALUES(d->>'ticket',sid,'factor',true,now_at+interval '5 minutes',ctx);
  RETURN jsonb_build_object('setup',setup);
 END IF;
 IF k.purpose IS DISTINCT FROM 'factor' OR NOT k.used THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 IF act='attempt' THEN
  IF k.tries>=5 THEN RETURN '{"limited":true}';END IF;
  UPDATE public.institution_sessions SET tries=tries+1 WHERE digest=proof;
  RETURN jsonb_build_object('staff',sid,'sealed',coalesce(k.factor_data->>'sealed',c.sealed));
 END IF;
 step_no:=(d->>'step')::bigint;
 IF act<>'finish' OR k.tries NOT BETWEEN 1 AND 5 OR step_no IS NULL OR
  abs(step_no-floor(extract(epoch from clock_timestamp())/30))>1 THEN RAISE EXCEPTION 'Code' USING ERRCODE='42501';END IF;
 ctx:=k.factor_data;
 IF (ctx->>'setup')::boolean THEN
  INSERT INTO public.institution_credentials(staff_id,pw,sealed,backup,last_step)
   VALUES(sid,coalesce(ctx->>'pw',c.pw),ctx->>'sealed',ctx->>'backup',step_no)
   ON CONFLICT(staff_id) DO UPDATE SET pw=excluded.pw,sealed=excluded.sealed,backup=excluded.backup,last_step=excluded.last_step;
 ELSE
  UPDATE public.institution_credentials SET pw=coalesce(ctx->>'pw',pw),last_step=step_no WHERE staff_id=sid AND last_step<step_no;
  IF NOT FOUND THEN RAISE EXCEPTION 'Replay' USING ERRCODE='42501';END IF;
 END IF;
 DELETE FROM public.institution_sessions WHERE staff_id=sid AND purpose IN ('session','factor');
 UPDATE public.institution_sessions SET used=true WHERE staff_id=sid AND purpose='login';
 INSERT INTO public.institution_sessions(digest,staff_id,purpose,expires_at)
 VALUES(d->>'next',sid,'session',clock_timestamp()+CASE WHEN d->>'remember'='true' THEN interval '7 days' ELSE interval '1 hour' END);
 INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation) VALUES(aid,sid,'signin');
 RETURN '{"saved":true}';
END;
$$;
REVOKE ALL ON FUNCTION public.institution_auth(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.institution_auth(text,text,text,jsonb) TO tulinkup_backend;
CREATE OR REPLACE FUNCTION public.institution_portal(origin text,op text,proof text,data jsonb)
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
   WHERE f.scope=origin AND (f.domain=nullif(data->>'domain','') OR (coalesce(data->>'domain','')='' AND NOT EXISTS(
      SELECT FROM public.institution_staff t2 JOIN public.institution_profiles f2 USING(application_id)
       WHERE t2.email=t.email AND t2.id<>t.id AND f2.scope=f.scope AND f2.status='active'
        AND t2.accepted_at IS NOT NULL AND t2.revoked_at IS NULL))) AND t.email=data->>'email' AND f.status='active'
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
 IF op='exchange' THEN RAISE EXCEPTION 'MFA required' USING ERRCODE='42501';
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
COMMIT;

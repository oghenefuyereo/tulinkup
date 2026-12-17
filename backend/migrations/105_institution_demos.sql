BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.valid_admin_permissions(grants text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT COALESCE(array_ndims(grants), 1) = 1
    AND cardinality(grants) = (SELECT count(DISTINCT value) FROM unnest(grants) AS value)
    AND grants <@ ARRAY['overview.read','users.read','users.status','tutors.read','tutors.approve','audit.read',
      'bookings.read','classes.read','settings.read','reports.read','reports.moderate',
      'verification.read','verification.review','reviews.delete','demos.manage','demos.host']::text[]
$$;
CREATE OR REPLACE FUNCTION public.institution_verify(origin text,proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE app public.institution_applications%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('institutions:'||origin,0));
 SELECT * INTO app FROM public.institution_applications WHERE scope=origin AND digest=proof AND state='unverified'
 AND created_at>clock_timestamp()-interval '30 minutes' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Expired' USING ERRCODE='P0404'; END IF;
 IF EXISTS(SELECT FROM public.institution_applications WHERE scope=origin AND email=app.email AND state='pending') THEN
   DELETE FROM public.institution_applications WHERE id=app.id;
   IF app.details->>'demo'='true' THEN
     UPDATE public.institution_applications SET details=jsonb_set(details,'{demo}','true'::jsonb)
      WHERE email=app.email AND scope=origin AND state='pending' RETURNING * INTO app;
     IF FOUND THEN RETURN jsonb_build_object('existing',true,'applicationId',app.id,'demo',true); END IF;
     RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';
   END IF;
   RETURN jsonb_build_object('existing',true);
 END IF;
 UPDATE public.institution_applications SET state='pending',digest=NULL,verified_at=clock_timestamp() WHERE id=app.id;
 INSERT INTO public.institution_notices(application_id,kind) VALUES(app.id,'receipt');
 INSERT INTO public.institution_notices(application_id,kind,admin_id)
 SELECT app.id,'review',u.id FROM public.users u JOIN public.admin_access a ON a.user_id=u.id
 WHERE u.role='admin' AND a.tier='super_admin' AND u.account_status='active' AND u.email_verified_at IS NOT NULL;
 RETURN jsonb_build_object('existing',false,'applicationId',app.id,'demo',app.details->'demo');
END;
$$;
CREATE OR REPLACE FUNCTION public.institution_mail(origin text,job uuid,claim uuid,delivered boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE notice record; ticket uuid:=gen_random_uuid();
BEGIN
 IF job IS NOT NULL THEN
  UPDATE public.institution_notices n SET lease=NULL,sent_at=CASE WHEN delivered THEN clock_timestamp() END,
    due=clock_timestamp()+make_interval(secs=>30*n.attempts*n.attempts)
   FROM public.institution_applications a WHERE a.id=n.application_id AND a.scope=origin AND n.id=job AND n.lease=claim AND n.sent_at IS NULL;
  RETURN jsonb_build_object('updated',FOUND);
 END IF;
 DELETE FROM public.institution_applications WHERE scope=origin AND state='unverified' AND created_at<clock_timestamp()-interval '1 day';
 SELECT n.id,n.kind,a.id AS application,coalesce(a.decided_at,a.verified_at) AS issued,CASE WHEN n.admin_id IS NULL THEN a.email ELSE u.email END AS recipient,a.details->'demo' AS demo
 INTO notice FROM public.institution_notices n JOIN public.institution_applications a ON a.id=n.application_id
 LEFT JOIN public.users u ON u.id=n.admin_id LEFT JOIN public.admin_access aa ON aa.user_id=u.id
 WHERE a.scope=origin AND n.sent_at IS NULL AND n.attempts<5 AND n.due<=clock_timestamp()
 AND (n.kind NOT IN ('review','receipt') OR a.state='pending')
 AND (n.admin_id IS NULL OR (aa.tier='super_admin' AND u.role='admin' AND u.account_status='active' AND u.email_verified_at IS NOT NULL))
 ORDER BY n.due,n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED;
 IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
 UPDATE public.institution_notices SET lease=ticket,attempts=attempts+1,due=clock_timestamp()+interval '3 minutes' WHERE id=notice.id;
 RETURN to_jsonb(notice)||jsonb_build_object('lease',ticket);
END;
$$;
CREATE TABLE public.institution_demos(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, host_id bigint NOT NULL REFERENCES public.users(id),
 starts_at timestamptz NOT NULL, created_by bigint NOT NULL REFERENCES public.users(id),
 application_id uuid REFERENCES public.institution_applications(id), state text NOT NULL DEFAULT 'open'
 CHECK(state IN ('open','scheduled','live','completed','cancelled','missed','withdrawn')),
 started_at timestamptz, ended_at timestamptz, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 changed_by bigint REFERENCES public.users(id), CHECK((state IN ('open','withdrawn'))=(application_id IS NULL))
);
CREATE UNIQUE INDEX demo_reservation ON public.institution_demos(application_id) WHERE state IN ('scheduled','live');
CREATE UNIQUE INDEX demo_host_time ON public.institution_demos(scope,host_id,starts_at) WHERE state IN ('open','scheduled','live');
CREATE INDEX demo_calendar ON public.institution_demos(scope,state,starts_at);
CREATE TABLE public.institution_demo_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES public.institution_applications(id),
 demo_id uuid REFERENCES public.institution_demos(id), kind text NOT NULL CHECK(kind IN ('invite','confirmed','rescheduled','cancelled','hour','soon')),
 for_host boolean NOT NULL DEFAULT false, due timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),lease uuid,attempts int NOT NULL DEFAULT 0,sent_at timestamptz,
 UNIQUE(demo_id,kind,for_host)
);
CREATE INDEX demo_jobs_due ON public.institution_demo_jobs(due) WHERE sent_at IS NULL AND attempts<5;
CREATE INDEX demo_jobs_rate ON public.institution_demo_jobs(application_id,created_at);
ALTER TABLE public.institution_demos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_demo_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.institution_demos,public.institution_demo_jobs FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.demo_allowed(uid bigint,permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.users u JOIN public.admin_access a ON a.user_id=u.id
 WHERE u.id=uid AND u.role='admin' AND u.account_status='active' AND u.email_verified_at IS NOT NULL
 AND (a.tier='super_admin' OR permission=ANY(public.effective_administrator_permissions(uid))))
$$;

CREATE FUNCTION public.demo_queue(entry public.institution_demos,event_name text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 INSERT INTO public.institution_demo_jobs(application_id,demo_id,kind,for_host,due)
 SELECT entry.application_id,entry.id,q.k,h.host,q.d FROM
 (VALUES(event_name,clock_timestamp()),('hour',entry.starts_at-interval '60 minutes'),('soon',entry.starts_at-interval '15 minutes')) q(k,d)
 CROSS JOIN (VALUES(true),(false)) h(host)
 WHERE q.k=event_name OR (event_name<>'cancelled' AND q.d>clock_timestamp())
 ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION public.demo_application_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x public.institution_demos%ROWTYPE;
BEGIN
 IF NEW.state='declined' THEN
  UPDATE public.institution_demos SET state='cancelled',ended_at=clock_timestamp(),changed_at=clock_timestamp(),changed_by=NEW.reviewer
   WHERE application_id=NEW.id AND state IN ('scheduled','live') RETURNING * INTO x;
  IF FOUND THEN PERFORM public.demo_queue(x,'cancelled'); END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER institution_decline_demo AFTER UPDATE OF state ON public.institution_applications FOR EACH ROW EXECUTE FUNCTION public.demo_application_state();

-- One transaction serializes calendar changes in a deployment. Guest identity is resolved
-- only by the server from a signed invitation. No guest-supplied account IDs are used.
CREATE FUNCTION public.institution_demo(origin text,uid bigint,ver integer,session_hash text,
 aid uuid,op text,slot uuid,previous uuid,host bigint,at_time timestamptz,page_start integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 manager boolean:=false; staff boolean:=uid IS NOT NULL; current_timepoint timestamptz;
 x public.institution_demos%ROWTYPE; old_entry public.institution_demos%ROWTYPE;
 app public.institution_applications%ROWTYPE; items jsonb; hosts jsonb; requests jsonb; available jsonb;
BEGIN
 IF origin IS NULL OR origin='' OR op IS NULL THEN RAISE EXCEPTION 'Invalid' USING ERRCODE='22023'; END IF;
 IF staff THEN
  manager:=public.demo_allowed(uid,'demos.manage');
  IF NOT (manager OR public.demo_allowed(uid,'demos.host')) OR NOT EXISTS(
    SELECT FROM public.admin_mfa_sessions s JOIN public.users u ON u.id=s.user_id WHERE s.user_id=uid
    AND s.digest=session_hash AND u.session_version=ver AND s.session_version=ver AND s.expires_at>clock_timestamp()
    AND s.seen_at>clock_timestamp()-interval '15 minutes'
    AND NOT EXISTS(SELECT FROM public.revoked_auth_sessions WHERE session_digest=session_hash) FOR SHARE OF u)
  THEN RAISE EXCEPTION 'Admin denied' USING ERRCODE='42501'; END IF;
  IF NOT manager AND op NOT IN ('list','history','start','join','end') THEN RAISE EXCEPTION 'Manager only' USING ERRCODE='42501'; END IF;
 ELSE
  IF aid IS NULL OR op NOT IN ('list','book','move','cancel','join') THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 END IF;
 IF op NOT IN ('list','history','requests') THEN PERFORM pg_advisory_xact_lock(hashtextextended('demos:'||origin,0)); END IF;
 current_timepoint:=clock_timestamp();
 IF aid IS NOT NULL THEN
  SELECT * INTO app FROM public.institution_applications WHERE id=aid AND scope=origin AND verified_at IS NOT NULL
   AND state IN ('pending','approved') AND details->>'demo'='true' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Demo unavailable' USING ERRCODE='P0404'; END IF;
 END IF;
 IF op IN ('list','history','requests') THEN
  IF page_start IS NULL OR page_start NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid' USING ERRCODE='22023'; END IF;
  IF staff THEN
   IF manager THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id::text,'name',u.full_name) ORDER BY u.full_name,u.id),'[]') INTO hosts
    FROM public.users u JOIN public.admin_access a ON a.user_id=u.id WHERE public.demo_allowed(u.id,'demos.host');
   END IF;
   IF op='requests' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.verified_at DESC,q.id),'[]') INTO items FROM (
      SELECT a.id,a.details->>'institution' AS institution,a.details->>'representative' AS representative,
       a.verified_at,a.email FROM public.institution_applications a WHERE a.scope=origin AND a.state IN ('pending','approved')
       AND a.details->>'demo'='true' AND NOT EXISTS(SELECT FROM public.institution_demos d WHERE d.application_id=a.id AND d.state IN ('scheduled','live','completed'))
       ORDER BY a.verified_at DESC,a.id LIMIT 21 OFFSET page_start) q;
   ELSE
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.sort_key,q.id),'[]') INTO items FROM (
     SELECT d.id,d.starts_at,d.state,u.full_name AS host,d.host_id=uid AS mine,a.details->>'institution' AS institution,
       a.details->>'representative' AS representative,d.application_id,
       CASE WHEN op='history' THEN -extract(epoch FROM d.starts_at) ELSE extract(epoch FROM d.starts_at) END AS sort_key
     FROM public.institution_demos d JOIN public.users u ON u.id=d.host_id LEFT JOIN public.institution_applications a ON a.id=d.application_id
     WHERE d.scope=origin AND (manager OR (d.host_id=uid AND d.application_id IS NOT NULL))
     AND (CASE WHEN op='history' THEN d.state IN ('cancelled','completed','missed') ELSE d.state IN ('open','scheduled','live') AND d.starts_at+interval '30 minutes'>current_timepoint END)
     ORDER BY sort_key,d.id LIMIT 21 OFFSET page_start) q;
   END IF;
  ELSE
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'state',d.state,'starts_at',d.starts_at)),'[]') INTO items
    FROM public.institution_demos d WHERE d.application_id=aid AND d.scope=origin AND d.state IN ('scheduled','live');
  END IF;
  IF manager OR NOT staff THEN
   SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.starts_at,q.id),'[]') INTO available FROM (
    SELECT d.id,d.starts_at,CASE WHEN manager THEN u.full_name END AS host FROM public.institution_demos d JOIN public.users u ON u.id=d.host_id
    WHERE d.scope=origin AND d.state='open' AND d.starts_at>current_timepoint AND public.demo_allowed(d.host_id,'demos.host')
    ORDER BY d.starts_at,d.id LIMIT 500) q;
  END IF;
  IF NOT staff AND EXISTS(SELECT FROM public.institution_demos WHERE application_id=aid AND state='completed') THEN
   RETURN jsonb_build_object('items','[]'::jsonb,'available','[]'::jsonb,'finished',true);
  END IF;
  RETURN jsonb_build_object('items',items-20,'hasMore',jsonb_array_length(items)>20,'manager',manager,'hosts',hosts,'available',available);
 END IF;
 IF op='invite' AND manager AND aid IS NOT NULL THEN
  IF EXISTS(SELECT FROM public.institution_demo_jobs WHERE application_id=aid AND kind='invite' AND created_at>current_timepoint-interval '5 minutes')
   THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0429'; END IF;
  INSERT INTO public.institution_demo_jobs(application_id,kind) VALUES(aid,'invite');
  RETURN jsonb_build_object('queued',true);
 END IF;
 IF op='add' AND manager THEN
  IF at_time IS NULL OR NOT isfinite(at_time) OR at_time<=current_timepoint OR at_time>current_timepoint+interval '90 days'
    OR date_trunc('minute',at_time)<>at_time OR NOT public.demo_allowed(host,'demos.host')
   THEN RAISE EXCEPTION 'Invalid host or time' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT FROM public.institution_demos d WHERE d.scope=origin AND d.host_id=host AND d.state IN ('open','scheduled','live')
   AND d.starts_at<at_time+interval '30 minutes' AND d.starts_at+interval '30 minutes'>at_time)
   THEN RAISE EXCEPTION 'Overlap' USING ERRCODE='P0409'; END IF;
  INSERT INTO public.institution_demos(scope,host_id,starts_at,created_by) VALUES(origin,host,at_time,uid) RETURNING * INTO x;
 ELSE
  SELECT * INTO x FROM public.institution_demos d WHERE d.scope=origin AND d.id=slot FOR UPDATE;
  IF NOT FOUND OR (NOT staff AND op NOT IN ('book','move') AND x.application_id IS DISTINCT FROM aid)
   THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  IF op='withdraw' AND manager AND x.state='open' THEN
   UPDATE public.institution_demos SET state='withdrawn',changed_by=uid,changed_at=current_timepoint WHERE id=slot RETURNING * INTO x;
  ELSIF op IN ('book','move') AND aid IS NOT NULL AND x.state='open' AND x.starts_at>current_timepoint AND public.demo_allowed(x.host_id,'demos.host') THEN
   IF (SELECT count(*) FROM public.institution_demo_jobs WHERE application_id=aid AND NOT for_host AND kind IN ('confirmed','rescheduled','cancelled') AND created_at>current_timepoint-interval '1 hour')>=8 AND NOT staff
   THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0429'; END IF;
   IF op='move' THEN
    UPDATE public.institution_demos SET state='cancelled',ended_at=current_timepoint,changed_at=current_timepoint,changed_by=uid
     WHERE id=previous AND application_id=aid AND scope=origin AND state='scheduled' AND starts_at>current_timepoint RETURNING * INTO old_entry;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale' USING ERRCODE='P0409'; END IF;
    PERFORM public.demo_queue(old_entry,'cancelled');
    DELETE FROM public.institution_demo_jobs WHERE demo_id=previous AND kind='cancelled' AND NOT for_host;
   END IF;
   IF EXISTS(SELECT FROM public.institution_demos WHERE application_id=aid AND state IN ('scheduled','live','completed'))
    THEN RAISE EXCEPTION 'Already booked' USING ERRCODE='P0409'; END IF;
   UPDATE public.institution_demos SET application_id=aid,state='scheduled',changed_by=uid,changed_at=current_timepoint WHERE id=slot RETURNING * INTO x;
   PERFORM public.demo_queue(x,CASE WHEN op='move' THEN 'rescheduled' ELSE 'confirmed' END);
  ELSIF op='cancel' AND x.state='scheduled' AND (manager OR x.application_id=aid) THEN
   UPDATE public.institution_demos SET state='cancelled',ended_at=current_timepoint,changed_by=uid,changed_at=current_timepoint WHERE id=slot RETURNING * INTO x;
   PERFORM public.demo_queue(x,'cancelled');
  ELSIF op IN ('start','join','end') THEN
   IF (staff AND (uid<>x.host_id OR NOT public.demo_allowed(uid,'demos.host'))) OR NOT public.demo_allowed(x.host_id,'demos.host')
    THEN RAISE EXCEPTION 'Assigned host only' USING ERRCODE='42501'; END IF;
   IF op='end' AND staff AND x.state='live' THEN
    UPDATE public.institution_demos SET state='completed',ended_at=current_timepoint,changed_at=current_timepoint,changed_by=uid WHERE id=slot RETURNING * INTO x;
   ELSIF op='start' AND staff AND x.state='scheduled' AND current_timepoint>=x.starts_at-interval '10 minutes' AND current_timepoint<x.starts_at+interval '30 minutes' THEN
    IF EXISTS(SELECT FROM public.institution_demos d WHERE d.host_id=uid AND d.scope=origin AND d.id<>slot
      AND d.state IN ('live','scheduled') AND d.starts_at<x.starts_at AND d.starts_at+interval '30 minutes'>current_timepoint)
     THEN RAISE EXCEPTION 'Previous call active' USING ERRCODE='P0409'; END IF;
    UPDATE public.institution_demos SET state='live',started_at=current_timepoint,changed_at=current_timepoint,changed_by=uid WHERE id=slot RETURNING * INTO x;
   ELSIF op<>'join' OR x.state<>'live' OR current_timepoint>=x.starts_at+interval '30 minutes' THEN RAISE EXCEPTION 'Closed' USING ERRCODE='P0409';
   END IF;
  ELSE RAISE EXCEPTION 'Stale' USING ERRCODE='P0409';
  END IF;
 END IF;
 RETURN jsonb_build_object('id',x.id,'state',x.state,'ends',x.starts_at+interval '30 minutes');
END;
$$;

CREATE FUNCTION public.institution_demo_worker(origin text,op text,ref uuid,ticket uuid,ok boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE x public.institution_demos%ROWTYPE; job record; next_lease uuid:=gen_random_uuid();
BEGIN
 IF op='check' THEN
  RETURN jsonb_build_object('allowed',EXISTS(SELECT FROM public.institution_demos d
   WHERE d.id=ref AND d.scope=origin AND d.state='live' AND d.starts_at+interval '30 minutes'>clock_timestamp()
    AND public.demo_allowed(d.host_id,'demos.host')));
 ELSIF op='expire' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('demos:'||origin,0));
  UPDATE public.institution_demos SET state=CASE state WHEN 'open' THEN 'withdrawn' WHEN 'live' THEN 'completed' ELSE 'missed' END,
    ended_at=clock_timestamp(),changed_at=clock_timestamp()
    WHERE scope=origin AND state IN ('scheduled','live','open') AND starts_at+interval '30 minutes'<=clock_timestamp();
  FOR x IN UPDATE public.institution_demos SET state=CASE WHEN state='open' THEN 'withdrawn' ELSE 'cancelled' END,
    ended_at=clock_timestamp(),changed_at=clock_timestamp()
    WHERE scope=origin AND state IN ('scheduled','live','open') AND NOT public.demo_allowed(host_id,'demos.host') RETURNING *
  LOOP
    IF x.application_id IS NOT NULL THEN PERFORM public.demo_queue(x,'cancelled'); END IF;
  END LOOP;
  RETURN '{}'::jsonb;
 ELSIF op='finish' THEN
  UPDATE public.institution_demo_jobs j SET lease=NULL,sent_at=CASE WHEN ok THEN clock_timestamp() END,
    due=clock_timestamp()+make_interval(secs=>30*j.attempts*j.attempts)
   FROM public.institution_applications a WHERE a.id=j.application_id AND a.scope=origin AND j.id=ref AND j.lease=ticket AND j.sent_at IS NULL;
  RETURN jsonb_build_object('updated',FOUND);
 ELSIF op='claim' THEN
  SELECT j.id,j.kind,j.for_host,j.application_id,coalesce(CASE j.kind WHEN 'hour' THEN d.starts_at-interval '1 hour' WHEN 'soon' THEN d.starts_at-interval '15 minutes' END,j.created_at) AS issued,d.starts_at,
   CASE WHEN j.for_host THEN u.email ELSE a.email END AS recipient
   INTO job FROM public.institution_demo_jobs j JOIN public.institution_applications a ON a.id=j.application_id
   LEFT JOIN public.institution_demos d ON d.id=j.demo_id LEFT JOIN public.users u ON u.id=d.host_id
   WHERE a.scope=origin AND j.sent_at IS NULL AND j.attempts<5 AND j.due<=clock_timestamp()
    AND (NOT j.for_host OR public.demo_allowed(d.host_id,'demos.host'))
    AND ((j.kind='cancelled' AND d.state='cancelled')
      OR (a.state IN ('pending','approved') AND
       ((j.kind='invite' AND NOT EXISTS(SELECT FROM public.institution_demos t WHERE t.application_id=a.id AND t.state='completed'))
        OR (j.kind IN ('confirmed','rescheduled','hour','soon') AND d.state='scheduled'
         AND d.starts_at>clock_timestamp() AND (j.kind<>'hour' OR d.starts_at>clock_timestamp()+interval '15 minutes')))))
   ORDER BY j.due,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  UPDATE public.institution_demo_jobs SET lease=next_lease,attempts=attempts+1,due=clock_timestamp()+interval '3 minutes' WHERE id=job.id;
  RETURN to_jsonb(job)||jsonb_build_object('lease',next_lease);
 END IF;
 RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023';
END;
$$;
REVOKE ALL ON FUNCTION public.demo_allowed(bigint,text), public.demo_queue(public.institution_demos,text),
 public.demo_application_state(),public.institution_demo(text,bigint,integer,text,uuid,text,uuid,uuid,bigint,timestamptz,integer),
 public.institution_demo_worker(text,text,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.institution_demo(text,bigint,integer,text,uuid,text,uuid,uuid,bigint,timestamptz,integer),
 public.institution_demo_worker(text,text,uuid,uuid,boolean) TO tulinkup_backend;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.institution_applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, email text NOT NULL,
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object' AND octet_length(details::text)<=16000),
 digest text UNIQUE CHECK(digest ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),verified_at timestamptz,
 state text NOT NULL DEFAULT 'unverified' CHECK(state IN ('unverified','pending','approved','declined')),
 reviewer bigint REFERENCES public.users(id), decided_at timestamptz, review_note text,
 CHECK((state='unverified')=(verified_at IS NULL) AND (state='unverified')=(digest IS NOT NULL)),
 CHECK((state IN ('approved','declined'))=(reviewer IS NOT NULL) AND (reviewer IS NULL)=(decided_at IS NULL))
);
CREATE INDEX institution_inbox ON public.institution_applications(scope,state,verified_at DESC,id);
CREATE INDEX institution_email ON public.institution_applications(scope,email,created_at DESC);
CREATE INDEX institution_recent ON public.institution_applications(scope,created_at DESC);
CREATE UNIQUE INDEX institution_pending ON public.institution_applications(scope,email) WHERE state='pending';
CREATE TABLE public.institution_notices(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),application_id uuid NOT NULL REFERENCES public.institution_applications ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('review','receipt','approved','declined')),
 admin_id bigint REFERENCES public.users(id), attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT now(), lease uuid, sent_at timestamptz,
 CHECK((kind='review')=(admin_id IS NOT NULL))
);
CREATE UNIQUE INDEX institution_notice_once ON public.institution_notices(application_id,kind,coalesce(admin_id,0));
CREATE INDEX institution_due ON public.institution_notices(due) WHERE sent_at IS NULL AND attempts<5;
ALTER TABLE public.institution_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.institution_applications,public.institution_notices FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.institution_apply(origin text,address text,info jsonb,proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE aid uuid;
BEGIN
 IF origin IS NULL OR length(origin) NOT BETWEEN 1 AND 200 OR address IS NULL OR length(address)>254
 OR address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$'
 OR info IS NULL OR NOT (info ?& ARRAY['institution','website','representative','role','country','type','size','services','demo'])
 THEN RAISE EXCEPTION 'Invalid application' USING ERRCODE='22023'; END IF;
 address:=lower(address);
 PERFORM pg_advisory_xact_lock(hashtextextended('institutions:'||origin,0));
 IF (SELECT count(*) FROM public.institution_applications WHERE scope=origin AND created_at>clock_timestamp()-interval '1 hour')>=100
 OR (SELECT count(*) FROM public.institution_applications WHERE scope=origin AND email=address AND created_at>clock_timestamp()-interval '1 hour')>=3
 OR EXISTS(SELECT FROM public.institution_applications WHERE scope=origin AND email=address AND created_at>clock_timestamp()-interval '60 seconds')
 THEN RAISE EXCEPTION 'Slow down' USING ERRCODE='P0429'; END IF;
 INSERT INTO public.institution_applications(scope,email,details,digest) VALUES(origin,address,info,proof) RETURNING id INTO aid;
 RETURN jsonb_build_object('id',aid);
END;
$$;

CREATE FUNCTION public.institution_verify(origin text,proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE app public.institution_applications%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('institutions:'||origin,0));
 SELECT * INTO app FROM public.institution_applications WHERE scope=origin AND digest=proof AND state='unverified'
 AND created_at>clock_timestamp()-interval '30 minutes' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Expired' USING ERRCODE='P0404'; END IF;
 IF EXISTS(SELECT FROM public.institution_applications WHERE scope=origin AND email=app.email AND state='pending') THEN
   DELETE FROM public.institution_applications WHERE id=app.id;
   RETURN jsonb_build_object('existing',true);
 END IF;
 UPDATE public.institution_applications SET state='pending',digest=NULL,verified_at=clock_timestamp() WHERE id=app.id;
 INSERT INTO public.institution_notices(application_id,kind) VALUES(app.id,'receipt');
 INSERT INTO public.institution_notices(application_id,kind,admin_id)
 SELECT app.id,'review',u.id FROM public.users u JOIN public.admin_access a ON a.user_id=u.id
 WHERE u.role='admin' AND a.tier='super_admin' AND u.account_status='active' AND u.email_verified_at IS NOT NULL;
 RETURN jsonb_build_object('existing',false,'demo',app.details->'demo');
END;
$$;

CREATE FUNCTION public.institution_review(origin text,actor bigint,ver integer,session_hash text,
 filter_state text,page_start integer,aid uuid,outcome text,note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE rows_json jsonb;
BEGIN
 IF public.administrator_governor(actor,ver,session_hash) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF aid IS NULL THEN
  IF filter_state IS NULL OR filter_state NOT IN ('pending','approved','declined') OR page_start IS NULL OR page_start NOT BETWEEN 0 AND 100000
  THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.verified_at DESC,q.id),'[]'::jsonb) INTO rows_json FROM (
   SELECT a.id,a.email,a.details,a.verified_at,a.state,a.reviewer::text,a.decided_at,a.review_note,
    EXISTS(SELECT FROM public.institution_notices n WHERE n.application_id=a.id AND n.attempts>=5 AND n.sent_at IS NULL AND n.due<=now()) AS mail_failed
   FROM public.institution_applications a WHERE a.scope=origin AND a.state=filter_state
   ORDER BY a.verified_at DESC,a.id LIMIT 11 OFFSET page_start) q;
  RETURN jsonb_build_object('items',rows_json-10,'hasMore',jsonb_array_length(rows_json)>10);
 END IF;
 IF outcome IS NULL OR outcome NOT IN ('approved','declined') OR note IS NULL OR length(btrim(note)) NOT BETWEEN 1 AND 1000 OR note !~ '[^[:space:]]'
 THEN RAISE EXCEPTION 'Invalid decision' USING ERRCODE='22023'; END IF;
 UPDATE public.institution_applications SET state=outcome,reviewer=actor,decided_at=clock_timestamp(),review_note=btrim(note)
 WHERE id=aid AND scope=origin AND state='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'Already reviewed' USING ERRCODE='P0409'; END IF;
 INSERT INTO public.institution_notices(application_id,kind) VALUES(aid,outcome);
 RETURN jsonb_build_object('state',outcome);
END;
$$;

CREATE FUNCTION public.institution_mail(origin text,job uuid,claim uuid,delivered boolean) RETURNS jsonb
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
 SELECT n.id,n.kind,CASE WHEN n.admin_id IS NULL THEN a.email ELSE u.email END AS recipient,a.details->'demo' AS demo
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

REVOKE ALL ON FUNCTION public.institution_apply(text,text,jsonb,text),public.institution_verify(text,text),
 public.institution_review(text,bigint,integer,text,text,integer,uuid,text,text),public.institution_mail(text,uuid,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.institution_apply(text,text,jsonb,text),public.institution_verify(text,text),
 public.institution_review(text,bigint,integer,text,text,integer,uuid,text,text),public.institution_mail(text,uuid,uuid,boolean)
 TO tulinkup_backend;
COMMIT;

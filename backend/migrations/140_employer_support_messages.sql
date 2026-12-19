BEGIN;
SET LOCAL lock_timeout='5s';

-- Separate official messages from applicant conversations. Employer identity and
-- environment are always resolved from existing authenticated sessions.
CREATE TABLE public.hiring_support_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company uuid NOT NULL REFERENCES public.hiring_employers(id) ON DELETE CASCADE,
 from_admin boolean NOT NULL,
 admin_id bigint,
 kind text NOT NULL CHECK(kind IN ('approved','declined','suspended','message')),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 read_at timestamptz,
 request_id uuid,
 review_revision integer,
 CHECK ((kind='message')=(request_id IS NOT NULL)),
 CHECK ((kind<>'message')=(review_revision IS NOT NULL)),
 CHECK (from_admin OR (admin_id IS NULL AND kind='message')),
 UNIQUE(company,from_admin,request_id),
 UNIQUE(company,review_revision)
);
CREATE INDEX hiring_support_latest ON public.hiring_support_messages(company,created_at DESC,id DESC);
CREATE INDEX hiring_support_unread ON public.hiring_support_messages(company,from_admin) WHERE read_at IS NULL;
ALTER TABLE public.hiring_support_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hiring_support_messages FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Capture every subsequent administrative review in the same transaction.
CREATE FUNCTION public.hiring_support_review_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.state IN ('approved','declined','suspended') AND NEW.reviewer IS NOT NULL
  AND NEW.state IS DISTINCT FROM OLD.state AND length(btrim(coalesce(NEW.reason,'')))>0 THEN
  INSERT INTO public.hiring_support_messages(company,from_admin,admin_id,kind,body,created_at,review_revision)
  VALUES(NEW.id,true,NEW.reviewer,NEW.state,left(btrim(NEW.reason),1500),coalesce(NEW.changed,clock_timestamp()),NEW.revision)
  ON CONFLICT(company,review_revision) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hiring_support_review_trigger() FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
CREATE TRIGGER hiring_support_review AFTER UPDATE OF state ON public.hiring_employers
 FOR EACH ROW EXECUTE FUNCTION public.hiring_support_review_trigger();

-- Only the latest saved review text exists for pre-migration reviews. Do not
-- fabricate older messages or send another email for these historical records.
INSERT INTO public.hiring_support_messages(company,from_admin,admin_id,kind,body,created_at,review_revision)
 SELECT e.id,true,e.reviewer,e.state,left(btrim(e.reason),1500),coalesce(e.changed,clock_timestamp()),e.revision
 FROM public.hiring_employers e WHERE e.state IN ('approved','declined','suspended') AND length(btrim(coalesce(e.reason,'')))>0
 ON CONFLICT(company,review_revision) DO NOTHING;

CREATE FUNCTION public.hiring_support_api(sc text,mode_key text,who bigint,ver int,proof text,op text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e public.hiring_employers%ROWTYPE; is_admin boolean; page_no integer; result jsonb; msg_id uuid; req uuid; body_text text;
BEGIN
 IF sc IS NULL OR length(sc) NOT BETWEEN 8 AND 200 OR jsonb_typeof(d) IS DISTINCT FROM 'object'
  OR mode_key IS NULL OR mode_key NOT IN ('admin','employer') OR op IS NULL THEN
  RAISE EXCEPTION 'Invalid support request' USING ERRCODE='22023';
 END IF;
 is_admin:=mode_key='admin';
 IF is_admin THEN
  IF public.administrator_governor(who,ver,proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF op='supportInbox' THEN
   page_no:=(d->>'page')::integer;
   IF page_no IS NULL OR page_no NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
   SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.unread DESC,q.latest_at DESC,q.id),'[]'::jsonb) INTO result FROM (
    SELECT h.id,coalesce(h.profile->>'name',h.email) AS name,h.email,h.state,
     (SELECT count(*) FROM public.hiring_support_messages m WHERE m.company=h.id AND NOT m.from_admin AND m.read_at IS NULL) AS unread,
     latest.created_at AS latest_at,latest.kind AS latest_kind
    FROM public.hiring_employers h
    JOIN LATERAL (SELECT m.created_at,m.kind FROM public.hiring_support_messages m WHERE m.company=h.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) latest ON true
    WHERE h.scope=sc ORDER BY unread DESC,latest_at DESC,h.id LIMIT 21 OFFSET page_no*20
   ) q;
   RETURN jsonb_build_object('items',result-20,'more',jsonb_array_length(result)>20);
  END IF;
  SELECT * INTO e FROM public.hiring_employers h WHERE h.id=(d->>'id')::uuid AND h.scope=sc FOR UPDATE;
 ELSE
  IF d ? 'id' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO e FROM public.hiring_employers h WHERE h.scope=sc AND h.session_hash=proof AND h.until_at>now() AND h.state<>'suspended' FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF op='supportSummary' AND NOT is_admin THEN
  RETURN jsonb_build_object('unread',(SELECT count(*) FROM public.hiring_support_messages m WHERE m.company=e.id AND m.from_admin AND m.read_at IS NULL),
   'latest',(SELECT jsonb_build_object('kind',m.kind,'createdAt',m.created_at) FROM public.hiring_support_messages m
    WHERE m.company=e.id AND m.from_admin ORDER BY m.created_at DESC,m.id DESC LIMIT 1));
 ELSIF op='supportThread' THEN
  page_no:=(d->>'page')::integer;
  IF page_no IS NULL OR page_no NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."createdAt" DESC,q.id DESC),'[]'::jsonb) INTO result FROM (
   SELECT m.id,m.from_admin AS "fromAdmin",m.kind,m.body,m.created_at AS "createdAt",m.read_at AS "readAt"
   FROM public.hiring_support_messages m WHERE m.company=e.id ORDER BY m.created_at DESC,m.id DESC LIMIT 21 OFFSET page_no*20
  ) q;
  RETURN jsonb_build_object('items',result-20,'more',jsonb_array_length(result)>20,'state',e.state,'name',coalesce(e.profile->>'name',e.email));
 ELSIF op='supportRead' THEN
  IF jsonb_typeof(d->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'ids') NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Invalid messages' USING ERRCODE='22023'; END IF;
  UPDATE public.hiring_support_messages m SET read_at=clock_timestamp()
   WHERE m.company=e.id AND m.from_admin<>is_admin AND m.read_at IS NULL
   AND m.id IN (SELECT value::uuid FROM jsonb_array_elements_text(d->'ids'));
  RETURN '{"saved":true}';
 ELSIF op='supportSend' THEN
  IF e.state='suspended' THEN RAISE EXCEPTION 'Employer access suspended' USING ERRCODE='42501'; END IF;
  req:=(d->>'requestId')::uuid; body_text:=btrim(d->>'body');
  IF req IS NULL OR body_text IS NULL OR length(body_text) NOT BETWEEN 1 AND 1500 THEN RAISE EXCEPTION 'Invalid message' USING ERRCODE='22023'; END IF;
  SELECT m.id INTO msg_id FROM public.hiring_support_messages m WHERE m.company=e.id AND m.from_admin=is_admin AND m.request_id=req;
  IF FOUND THEN RETURN jsonb_build_object('saved',true,'id',msg_id); END IF;
  IF NOT public.hiring_limit(sc,'support:'||CASE WHEN is_admin THEN 'admin:'||who::text ELSE 'employer:'||e.id::text END,60) THEN
   RAISE EXCEPTION 'Limit' USING ERRCODE='P0429';
  END IF;
  INSERT INTO public.hiring_support_messages(company,from_admin,admin_id,kind,body,request_id)
   VALUES(e.id,is_admin,CASE WHEN is_admin THEN who END,'message',body_text,req) RETURNING id INTO msg_id;
  IF is_admin THEN
   -- Existing notification worker sends a generic notice, never message body.
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref,destination)
    VALUES(sc,'employer_support_message',msg_id,who::text,e.email);
  END IF;
  RETURN jsonb_build_object('saved',true,'id',msg_id);
 END IF;
 RAISE EXCEPTION 'Denied' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.hiring_support_api(text,text,bigint,int,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.hiring_support_api(text,text,bigint,int,text,text,jsonb) TO tulinkup_backend;
COMMIT;

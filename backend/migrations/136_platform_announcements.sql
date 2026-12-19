BEGIN;
SET LOCAL lock_timeout='5s';

-- Add to the existing bell without replacing previous notification event types.
DO $$
DECLARE old_expr text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT old_expr FROM pg_constraint
 WHERE conrelid='public.in_app_notifications'::regclass AND conname='in_app_notifications_event_type_check';
 EXECUTE 'ALTER TABLE public.in_app_notifications DROP CONSTRAINT in_app_notifications_event_type_check, ADD CONSTRAINT in_app_notifications_event_type_check CHECK (('||old_expr||') OR event_type=''platform_announcement'')';
END $$;

CREATE TABLE public.platform_announcements(
 id uuid PRIMARY KEY,
 scope text NOT NULL,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 150),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 audience text NOT NULL CHECK(audience IN ('everyone','student','tutor','institution')),
 image_url text CHECK(length(image_url)<=1000),
 action_url text CHECK(length(action_url)<=1000),
 action_label text CHECK(length(btrim(action_label)) BETWEEN 1 AND 60),
 CHECK((action_url IS NULL)=(action_label IS NULL)),
 starts_at timestamptz NOT NULL CHECK(isfinite(starts_at)),
 ends_at timestamptz CHECK(isfinite(ends_at) AND ends_at>starts_at),
 published boolean NOT NULL DEFAULT false,
 pinned boolean NOT NULL DEFAULT false,
 notify boolean NOT NULL DEFAULT false,
 notified_at timestamptz,
 notified_count integer NOT NULL DEFAULT 0,
 removed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 created_by bigint NOT NULL REFERENCES public.users(id),
 updated_by bigint NOT NULL REFERENCES public.users(id),
 version integer NOT NULL DEFAULT 0 CHECK(version>=0)
);
CREATE INDEX platform_announcement_visible ON public.platform_announcements(scope,pinned DESC,starts_at DESC,id) WHERE published AND removed_at IS NULL;
CREATE INDEX platform_announcement_due ON public.platform_announcements(scope,starts_at,id) WHERE published AND notify AND notified_at IS NULL AND removed_at IS NULL;
ALTER TABLE public.platform_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_announcements FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

-- Staff use a separate institutional portal credential. Platform accounts only
-- qualify for institution targeting if their verified email is accepted staff.
CREATE FUNCTION public.platform_announcement_matches(p_scope text,p_user bigint,p_audience text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p_audience='everyone' OR EXISTS(
  SELECT FROM public.users u WHERE u.id=p_user AND u.account_status='active' AND u.email_verified_at IS NOT NULL
   AND (u.role::text=p_audience OR (p_audience='institution' AND EXISTS(
     SELECT FROM public.institution_staff s JOIN public.institution_profiles p USING(application_id)
     WHERE p.scope=p_scope AND p.status='active' AND s.accepted_at IS NOT NULL AND s.revoked_at IS NULL
       AND lower(s.email)=lower(u.email))))
 )
$$;

CREATE FUNCTION public.platform_announcement_public(p_scope text,p_user bigint,p_school_proof text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE is_school boolean:=false; items jsonb; more boolean;
BEGIN
 IF p_scope IS NULL OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_school_proof IS NOT NULL THEN
   SELECT EXISTS(SELECT FROM public.institution_sessions x JOIN public.institution_staff s ON s.id=x.staff_id
      JOIN public.institution_profiles p USING(application_id)
      WHERE x.digest=p_school_proof AND x.purpose='session' AND NOT x.used AND x.expires_at>clock_timestamp()
       AND p.scope=p_scope AND p.status='active' AND s.accepted_at IS NOT NULL AND s.revoked_at IS NULL) INTO is_school;
   IF NOT is_school THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 END IF;
 WITH selected AS (
  SELECT id,title,body,audience,image_url,action_url,action_label,starts_at,ends_at,pinned
  FROM public.platform_announcements a WHERE a.scope=p_scope AND a.published AND a.removed_at IS NULL
   AND a.starts_at<=now() AND (a.ends_at IS NULL OR a.ends_at>now())
   AND (public.platform_announcement_matches(p_scope,p_user,a.audience) OR (is_school AND a.audience='institution'))
  ORDER BY pinned DESC,starts_at DESC,id DESC LIMIT 21 OFFSET p_offset
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY pinned DESC,starts_at DESC,id DESC) AS rn FROM selected)
 SELECT coalesce(jsonb_agg(to_jsonb(numbered)-'rn' ORDER BY rn) FILTER(WHERE rn<=20),'[]'::jsonb),count(*)>20 INTO items,more FROM numbered;
 RETURN jsonb_build_object('items',items,'more',more AND p_offset+20<=100000);
END $$;

CREATE FUNCTION public.platform_announcement_admin(p_scope text,p_actor bigint,p_version integer,p_proof text,p_action text,p_id uuid,p_expected integer,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE item public.platform_announcements%ROWTYPE; items jsonb; more boolean; stamp timestamptz:=clock_timestamp(); off integer;
BEGIN
 IF p_scope IS NULL OR public.administrator_governor(p_actor,p_version,p_proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF p_action='list' THEN
  off:=(p_data->>'offset')::integer;
  IF off IS NULL OR off NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid offset' USING ERRCODE='22023'; END IF;
  WITH selected AS (SELECT * FROM public.platform_announcements WHERE scope=p_scope ORDER BY updated_at DESC,id DESC LIMIT 21 OFFSET off),
  numbered AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id DESC) rn FROM selected)
  SELECT coalesce(jsonb_agg(to_jsonb(numbered)-'rn'-'scope' ORDER BY rn) FILTER(WHERE rn<=20),'[]'::jsonb),count(*)>20 INTO items,more FROM numbered;
  RETURN jsonb_build_object('items',items,'more',more AND off+20<=100000);
 END IF;
 IF p_id IS NULL THEN RAISE EXCEPTION 'Invalid id' USING ERRCODE='22023'; END IF;
 IF p_action='create' THEN
  INSERT INTO public.platform_announcements(id,scope,title,body,audience,image_url,action_url,action_label,starts_at,ends_at,published,pinned,notify,created_by,updated_by)
  VALUES(p_id,p_scope,p_data->>'title',p_data->>'body',p_data->>'audience',p_data->>'image_url',p_data->>'action_url',p_data->>'action_label',
   (p_data->>'starts_at')::timestamptz,(p_data->>'ends_at')::timestamptz,(p_data->>'published')::boolean,(p_data->>'pinned')::boolean,(p_data->>'notify')::boolean,p_actor,p_actor)
  ON CONFLICT(id) DO NOTHING RETURNING * INTO item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Already exists' USING ERRCODE='P0409'; END IF;
 ELSE
  SELECT * INTO item FROM public.platform_announcements WHERE id=p_id AND scope=p_scope AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  IF item.version IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
  IF p_action='update' THEN
   UPDATE public.platform_announcements SET title=p_data->>'title',body=p_data->>'body',audience=p_data->>'audience',
    image_url=p_data->>'image_url',action_url=p_data->>'action_url',action_label=p_data->>'action_label',
    starts_at=(p_data->>'starts_at')::timestamptz,ends_at=(p_data->>'ends_at')::timestamptz,
    published=(p_data->>'published')::boolean,pinned=(p_data->>'pinned')::boolean,notify=(p_data->>'notify')::boolean,
    updated_at=stamp,updated_by=p_actor,version=version+1 WHERE id=p_id RETURNING * INTO item;
  ELSIF p_action IN ('publish','unpublish','delete') THEN
   UPDATE public.platform_announcements SET published=p_action='publish',removed_at=CASE WHEN p_action='delete' THEN stamp ELSE NULL END,
    updated_at=stamp,updated_by=p_actor,version=version+1 WHERE id=p_id RETURNING * INTO item;
  ELSE RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN jsonb_build_object('item',to_jsonb(item)-'scope');
END $$;

-- Lock due announcements and emit once, atomically with the delivery marker.
-- A retry or second Render instance cannot send duplicate notifications.
CREATE FUNCTION public.platform_announcement_due(p_scope text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.platform_announcements%ROWTYPE; n integer; total integer:=0;
BEGIN
 FOR a IN SELECT * FROM public.platform_announcements WHERE scope=p_scope AND published AND notify AND notified_at IS NULL
  AND removed_at IS NULL AND starts_at<=now() AND (ends_at IS NULL OR ends_at>now())
  ORDER BY starts_at,id LIMIT 5 FOR UPDATE SKIP LOCKED
 LOOP
  INSERT INTO public.in_app_notifications(id,recipient_user_id,scope,event_type)
  SELECT gen_random_uuid(),u.id,p_scope,'platform_announcement' FROM public.users u
   WHERE u.account_status='active' AND u.email_verified_at IS NOT NULL
    AND public.platform_announcement_matches(p_scope,u.id,a.audience);
  GET DIAGNOSTICS n=ROW_COUNT;
  UPDATE public.platform_announcements SET notified_at=clock_timestamp(),notified_count=n WHERE id=a.id;
  total:=total+n;
 END LOOP;
 RETURN total;
END $$;

REVOKE ALL ON FUNCTION public.platform_announcement_matches(text,bigint,text),public.platform_announcement_public(text,bigint,text,integer),
 public.platform_announcement_admin(text,bigint,integer,text,text,uuid,integer,jsonb),public.platform_announcement_due(text)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.platform_announcement_public(text,bigint,text,integer),
 public.platform_announcement_admin(text,bigint,integer,text,text,uuid,integer,jsonb),public.platform_announcement_due(text) TO tulinkup_backend;
COMMIT;

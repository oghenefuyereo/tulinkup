BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.institution_profiles(
 application_id uuid PRIMARY KEY REFERENCES public.institution_applications(id),
 scope text NOT NULL, domain text NOT NULL CHECK(domain=lower(domain) AND length(domain)<=253),
 challenge uuid NOT NULL DEFAULT gen_random_uuid(), verified_at timestamptz,
 status text NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','review','active','suspended','deactivated')),
 display_name text, summary text, color text, logo text,
 version integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(status<>'active' OR (verified_at IS NOT NULL AND display_name IS NOT NULL))
);
CREATE UNIQUE INDEX institution_verified_domain ON public.institution_profiles(scope,domain)
 WHERE (verified_at IS NOT NULL OR status='suspended') AND status<>'deactivated';
CREATE TABLE public.institution_staff(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 application_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 email text NOT NULL, is_primary boolean NOT NULL,
 digest text UNIQUE CHECK(digest ~ '^[a-f0-9]{64}$'), expires_at timestamptz,
 invited_at timestamptz NOT NULL DEFAULT clock_timestamp(), accepted_at timestamptz,
 revoked_at timestamptz, UNIQUE(application_id,email),
 CHECK((digest IS NULL)=(expires_at IS NULL))
);
CREATE UNIQUE INDEX institution_primary ON public.institution_staff(application_id) WHERE is_primary;
CREATE TABLE public.institution_onboarding_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), application_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 actor_id bigint REFERENCES public.users(id),staff_id uuid REFERENCES public.institution_staff(id),
 operation text NOT NULL,reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.institution_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_onboarding_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.institution_profiles,public.institution_staff,public.institution_onboarding_events
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.institution_staff_active(origin text,aid uuid,sid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.institution_profiles p JOIN public.institution_staff t USING(application_id)
 WHERE p.scope=origin AND p.application_id=aid AND p.status='active' AND t.id=sid AND t.accepted_at IS NOT NULL AND t.revoked_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.institution_staff_active(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.institution_setup(origin text,actor bigint,ver integer,session_hash text,
 aid uuid,expected integer,op text,payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 a public.institution_applications%ROWTYPE; p public.institution_profiles%ROWTYPE; s public.institution_staff%ROWTYPE;
 site text; target text; note text:=btrim(payload->>'reason'); result jsonb; stamp timestamptz:=clock_timestamp();
BEGIN
 IF origin IS NULL OR op IS NULL OR payload IS NULL THEN RAISE EXCEPTION 'Bad request' USING ERRCODE='22023'; END IF;
 IF actor IS NULL THEN
  IF op NOT IN ('preview','accept') OR payload->>'digest' IS NULL THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT t.application_id INTO aid FROM public.institution_staff t WHERE t.digest=payload->>'digest';
 ELSE
  IF public.administrator_governor(actor,ver,session_hash) IS NOT TRUE OR op IN ('preview','accept')
   THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO a FROM public.institution_applications WHERE id=aid AND scope=origin AND state='approved' AND verified_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 site:=regexp_replace(lower(a.details->>'website'),'^https://(www[.])?','');
 IF site IS NULL OR site !~ '^[a-z0-9.-]+[.][a-z]{2,63}$' OR length(site)>240 OR site LIKE '%..%'
  OR NOT (split_part(a.email,'@',2)=site OR right(split_part(a.email,'@',2),length(site)+1)='.'||site)
  THEN RAISE EXCEPTION 'Invalid domain' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.institution_profiles WHERE application_id=aid AND scope=origin FOR UPDATE;
 IF actor IS NULL THEN
  SELECT * INTO s FROM public.institution_staff WHERE application_id=aid AND digest=payload->>'digest'
    AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR NOT ((s.is_primary AND p.status='invited') OR (NOT s.is_primary AND p.status='active'))
   THEN RAISE EXCEPTION 'Expired' USING ERRCODE='P0404'; END IF;
  IF op='preview' THEN RETURN jsonb_build_object('name',coalesce(p.display_name,a.details->>'institution'),
    'primary',s.is_primary,'domain',site,'challenge',CASE WHEN s.is_primary THEN p.challenge END); END IF;
  IF payload->'authorized' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Consent required' USING ERRCODE='22023'; END IF;
  IF s.is_primary THEN
   IF coalesce(length(btrim(payload->>'name')),0) NOT BETWEEN 2 AND 180 OR coalesce(length(btrim(payload->>'summary')),0) NOT BETWEEN 10 AND 1200
    OR coalesce(payload->>'color','') !~ '^#[A-Fa-f0-9]{6}$' OR (payload->>'logo' IS NOT NULL AND
     (length(payload->>'logo')>90000 OR payload->>'logo' !~ '^data:image/webp;base64,[A-Za-z0-9+/]+=*$'))
    THEN RAISE EXCEPTION 'Bad profile' USING ERRCODE='22023'; END IF;
   UPDATE public.institution_profiles SET display_name=btrim(payload->>'name'),summary=btrim(payload->>'summary'),
    color=payload->>'color',logo=payload->>'logo',status='review' WHERE application_id=aid;
  END IF;
  UPDATE public.institution_staff SET accepted_at=stamp,digest=NULL,expires_at=NULL WHERE id=s.id;
 ELSIF op='get' THEN
  RETURN jsonb_build_object('domain',site,'version',coalesce(p.version,0),'status',coalesce(p.status,'new'),
   'challenge',p.challenge,'verified',p.verified_at,'name',p.display_name,'summary',p.summary,'color',p.color,'logo',p.logo,
   'staff',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'email',t.email,'primary',t.is_primary,
    'active',public.institution_staff_active(origin,aid,t.id),'accepted',t.accepted_at,'expires',t.expires_at,'revoked',t.revoked_at) ORDER BY t.is_primary DESC,t.email)
    FROM public.institution_staff t WHERE t.application_id=aid),'[]'::jsonb),
   'events',coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC) FROM
    (SELECT operation,created_at,actor_id::text,reason,staff_id FROM public.institution_onboarding_events
     WHERE application_id=aid ORDER BY created_at DESC LIMIT 12) q),'[]'::jsonb));
 ELSE
  IF expected IS DISTINCT FROM coalesce(p.version,0) THEN RAISE EXCEPTION 'Refresh' USING ERRCODE='P0409'; END IF;
  IF op='invite' AND p.application_id IS NULL THEN
   INSERT INTO public.institution_profiles(application_id,scope,domain) VALUES(aid,origin,site) RETURNING * INTO p;
  END IF;
  IF p.application_id IS NULL OR p.status='deactivated' THEN RAISE EXCEPTION 'Closed' USING ERRCODE='P0409'; END IF;
  IF (op='invite' AND p.status='invited') OR (op='staff' AND p.status='active') THEN
   target:=CASE WHEN op='invite' THEN a.email ELSE lower(payload->>'email') END;
   IF target IS NULL OR length(target)>254 OR target !~ '^[^@[:space:]]+@[a-z0-9.-]+$'
    OR (op='staff' AND (target=a.email OR split_part(target,'@',2)<>site))
    OR coalesce(payload->>'digest','') !~ '^[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Invalid recipient' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT FROM public.institution_staff WHERE application_id=aid AND email=target AND invited_at>stamp-interval '60 seconds')
    OR (SELECT count(*) FROM public.institution_onboarding_events WHERE application_id=aid AND operation IN ('invite','staff') AND created_at>stamp-interval '1 hour')>=12
    THEN RAISE EXCEPTION 'Wait' USING ERRCODE='P0429'; END IF;
   IF EXISTS(SELECT FROM public.institution_staff WHERE application_id=aid AND email=target AND accepted_at IS NOT NULL AND revoked_at IS NULL)
    OR (op='staff' AND (SELECT count(*) FROM public.institution_staff WHERE application_id=aid AND revoked_at IS NULL AND email<>target)>=20)
    THEN RAISE EXCEPTION 'Already assigned' USING ERRCODE='P0409'; END IF;
   INSERT INTO public.institution_staff(application_id,email,is_primary,digest,expires_at,invited_at)
    VALUES(aid,target,op='invite',payload->>'digest',stamp+interval '48 hours',stamp)
    ON CONFLICT(application_id,email) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at,
      invited_at=stamp,accepted_at=NULL,revoked_at=NULL RETURNING * INTO s;
  ELSIF op='return' AND p.status='review' AND coalesce(length(note),0) BETWEEN 3 AND 500 THEN
   UPDATE public.institution_staff SET revoked_at=stamp,accepted_at=NULL WHERE application_id=aid AND is_primary RETURNING * INTO s;
   UPDATE public.institution_profiles SET status='invited',summary=NULL,display_name=NULL,color=NULL,logo=NULL WHERE application_id=aid;
  ELSIF op='verify' AND p.status IN ('invited','review','suspended') AND payload->>'challenge'=p.challenge::text THEN
   BEGIN
    UPDATE public.institution_profiles SET verified_at=stamp WHERE application_id=aid;
   EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Domain claimed' USING ERRCODE='P0409'; END;
  ELSIF op='revoke' AND p.status IN ('active','suspended') THEN
   UPDATE public.institution_staff SET revoked_at=stamp,digest=NULL,expires_at=NULL WHERE application_id=aid AND id=(payload->>'staffId')::uuid
    AND NOT is_primary AND revoked_at IS NULL RETURNING * INTO s;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  ELSIF op IN ('activate','suspend','deactivate') THEN
   IF coalesce(length(note),0) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Reason required' USING ERRCODE='22023'; END IF;
   IF op='activate' AND p.status IN ('review','suspended') AND p.verified_at>stamp-interval '7 days'
      AND EXISTS(SELECT FROM public.institution_staff WHERE application_id=aid AND is_primary AND accepted_at IS NOT NULL AND revoked_at IS NULL) THEN
    UPDATE public.institution_profiles SET status='active' WHERE application_id=aid;
   ELSIF op='suspend' AND p.status='active' THEN
    UPDATE public.institution_profiles SET status='suspended',verified_at=NULL,challenge=gen_random_uuid() WHERE application_id=aid;
    UPDATE public.institution_staff SET revoked_at=stamp,digest=NULL,expires_at=NULL WHERE application_id=aid AND accepted_at IS NULL;
   ELSIF op='deactivate' THEN
    UPDATE public.institution_profiles SET status='deactivated' WHERE application_id=aid;
    UPDATE public.institution_staff SET revoked_at=coalesce(revoked_at,stamp),digest=NULL,expires_at=NULL WHERE application_id=aid;
   ELSE RAISE EXCEPTION 'Check state and domain' USING ERRCODE='P0409'; END IF;
  ELSE RAISE EXCEPTION 'Action unavailable' USING ERRCODE='P0409'; END IF;
 END IF;
 UPDATE public.institution_profiles SET version=version+1,updated_at=stamp WHERE application_id=aid RETURNING * INTO p;
 INSERT INTO public.institution_onboarding_events(application_id,actor_id,staff_id,operation,reason)
  VALUES(aid,actor,s.id,op,note);
 result:=jsonb_build_object('status',p.status,'version',p.version);
 IF op IN ('invite','staff') THEN result:=result||jsonb_build_object('recipient',target,'invitation',s.id); END IF;
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.institution_setup(text,bigint,integer,text,uuid,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.institution_setup(text,bigint,integer,text,uuid,integer,text,jsonb) TO tulinkup_backend;
COMMIT;

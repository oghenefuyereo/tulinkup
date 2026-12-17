BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.sponsored_intakes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 school uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 campus bigint NOT NULL REFERENCES public.campus_institutions(id),
 terms text CHECK(length(btrim(terms)) BETWEEN 10 AND 1200),
 accepting boolean NOT NULL DEFAULT false, revoked_at timestamptz,
 CHECK(NOT accepting OR (terms IS NOT NULL AND revoked_at IS NULL))
);
CREATE UNIQUE INDEX sponsored_active ON public.sponsored_intakes(school) WHERE revoked_at IS NULL;
CREATE TABLE public.sponsored_applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), intake uuid NOT NULL REFERENCES public.sponsored_intakes(id),
 student bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 subject text NOT NULL CHECK(length(btrim(subject)) BETWEEN 2 AND 100),
 experience text NOT NULL CHECK(length(btrim(experience)) BETWEEN 10 AND 1200),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','shortlisted','declined','withdrawn')),
 reviewer uuid REFERENCES public.institution_staff(id),changed_at timestamptz,
 UNIQUE(intake,student)
);
CREATE INDEX sponsored_student ON public.sponsored_applications(student);
ALTER TABLE public.sponsored_intakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sponsored_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sponsored_intakes,public.sponsored_applications FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.sponsored_retire() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='institution_connections' THEN
  UPDATE public.sponsored_intakes SET accepting=false,revoked_at=clock_timestamp() WHERE school=OLD.application_id AND revoked_at IS NULL;
 ELSE
  IF TG_OP='UPDATE' AND NEW.status='active' AND NEW.affiliation_type='student' THEN RETURN NULL; END IF;
  UPDATE public.sponsored_applications a SET status='withdrawn',changed_at=clock_timestamp() FROM public.sponsored_intakes i
    WHERE a.student=OLD.user_id AND a.intake=i.id AND i.campus=OLD.institution_id AND a.status IN ('pending','shortlisted');
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER sponsored_disconnect AFTER DELETE ON public.institution_connections FOR EACH ROW EXECUTE FUNCTION public.sponsored_retire();
CREATE TRIGGER sponsored_leave AFTER DELETE OR UPDATE OF status,affiliation_type ON public.campus_memberships FOR EACH ROW EXECUTE FUNCTION public.sponsored_retire();
CREATE FUNCTION public.sponsored_admin(origin text,actor bigint,ver integer,proof text,aid uuid,op text,cid bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; current_id bigint;
BEGIN
 result:=public.institution_link(origin,actor,ver,proof,aid,'options',NULL);
 current_id:=(result->>'campus')::bigint;
 IF op IN ('enable','disable') THEN
  IF cid IS NULL OR cid IS DISTINCT FROM current_id OR NOT public.institution_matches(aid,cid) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409'; END IF;
  IF op='enable' THEN
   INSERT INTO public.sponsored_intakes(school,campus) VALUES(aid,cid);
  ELSE
   UPDATE public.sponsored_intakes SET accepting=false,revoked_at=clock_timestamp() WHERE school=aid AND campus=cid AND revoked_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
  END IF;
  INSERT INTO public.institution_onboarding_events(application_id,actor_id,operation,reason) VALUES(aid,actor,'sponsor_'||op,cid::text);
 ELSIF op IS DISTINCT FROM 'options' THEN RAISE EXCEPTION 'Invalid' USING ERRCODE='22023'; END IF;
 RETURN result||jsonb_build_object('sponsored',EXISTS(SELECT FROM public.sponsored_intakes WHERE school=aid AND campus=current_id AND revoked_at IS NULL));
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Already enabled' USING ERRCODE='P0409';
END;
$$;

CREATE FUNCTION public.sponsored_school(origin text,op text,proof text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE who jsonb; sid uuid; aid uuid; cid bigint; program public.sponsored_intakes%ROWTYPE; entries jsonb; pos integer:=coalesce((data->>'offset')::integer,0); obj uuid;
BEGIN
 who:=public.institution_portal(origin,'overview',proof,'{}');
 SELECT s.id,s.application_id,c.campus_id INTO sid,aid,cid FROM public.institution_sessions k JOIN public.institution_staff s ON k.staff_id=s.id
 JOIN public.institution_connections c ON c.application_id=s.application_id WHERE k.digest=proof AND c.scope=origin AND public.institution_matches(s.application_id,c.campus_id);
 IF NOT FOUND OR who->>'primary' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO program FROM public.sponsored_intakes WHERE school=aid AND campus=cid AND revoked_at IS NULL FOR UPDATE;
 IF op='sponsored' AND pos BETWEEN 0 AND 100000 THEN
  IF program.id IS NULL THEN RETURN '{"enabled":false,"items":[],"more":false}'::jsonb; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.submitted_at DESC,t.id),'[]') INTO entries FROM (
    SELECT a.id,u.full_name,a.subject,a.experience,a.status,a.submitted_at FROM public.sponsored_applications a
    JOIN public.users u ON u.id=a.student JOIN public.campus_memberships m ON m.user_id=a.student AND m.institution_id=cid
    JOIN public.campus_institution_domains d ON d.institution_id=cid AND d.domain=m.verified_email_domain AND d.enabled
    WHERE a.intake=program.id AND a.status<>'withdrawn' AND u.account_status='active' AND u.role='student' AND u.email_verified_at IS NOT NULL
     AND m.status='active' AND m.affiliation_type='student' ORDER BY a.submitted_at DESC,a.id LIMIT 21 OFFSET pos) t;
  RETURN jsonb_build_object('enabled',true,'intake',program.id,'accepting',program.accepting,'terms',program.terms,'items',entries-20,'more',jsonb_array_length(entries)>20);
 END IF;
 IF program.id IS NULL OR program.id IS DISTINCT FROM (data->>'intake')::uuid THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
 obj:=program.id;
 IF op='openSponsored' AND NOT program.accepting AND (program.terms IS NULL OR program.terms=btrim(data->>'terms')) THEN
  UPDATE public.sponsored_intakes SET accepting=true,terms=btrim(data->>'terms') WHERE id=program.id;
 ELSIF op='pauseSponsored' AND program.accepting THEN
  UPDATE public.sponsored_intakes SET accepting=false WHERE id=program.id;
 ELSIF op='decideSponsored' AND data->>'decision' IN ('shortlisted','declined') THEN
  UPDATE public.sponsored_applications a SET status=data->>'decision',reviewer=sid,changed_at=clock_timestamp()
   FROM public.campus_memberships m JOIN public.users u ON u.id=m.user_id
   JOIN public.campus_institution_domains d ON d.institution_id=m.institution_id AND d.domain=m.verified_email_domain AND d.enabled
   WHERE a.id=(data->>'id')::uuid AND a.intake=program.id AND a.status='pending' AND m.user_id=a.student AND m.institution_id=cid
    AND m.status='active' AND m.affiliation_type='student' AND u.role='student' AND u.account_status='active' AND u.email_verified_at IS NOT NULL RETURNING a.id INTO obj;
  IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
 ELSE RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409'; END IF;
 INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation,reason) VALUES(aid,sid,op,obj::text);
 RETURN '{"saved":true}'::jsonb;
END;
$$;

CREATE FUNCTION public.sponsored_student(origin text,actor bigint,op text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; target uuid:=(data->>'intake')::uuid; available boolean;
BEGIN
 PERFORM FROM public.users WHERE id=actor AND role='student' AND account_status='active' AND email_verified_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF op='opportunities' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',b.name,'terms',i.terms,'status',a.status,'subject',a.subject,'accepting',i.accepting) ORDER BY b.name),'[]')
   INTO result FROM public.sponsored_intakes i JOIN public.institution_connections c ON c.application_id=i.school AND c.campus_id=i.campus
   JOIN public.institution_profiles p ON p.application_id=i.school AND p.scope=origin
   JOIN public.campus_institutions b ON b.id=i.campus
   JOIN public.campus_memberships m ON m.institution_id=i.campus AND m.user_id=actor
   JOIN public.campus_institution_domains d ON d.institution_id=i.campus AND d.domain=m.verified_email_domain AND d.enabled
   LEFT JOIN public.sponsored_applications a ON a.intake=i.id AND a.student=actor
   WHERE c.scope=origin AND public.institution_matches(i.school,i.campus) AND i.revoked_at IS NULL AND (i.accepting OR a.id IS NOT NULL)
    AND m.status='active' AND m.affiliation_type='student';
  RETURN jsonb_build_object('items',result);
 END IF;
 SELECT i.accepting INTO available FROM public.sponsored_intakes i JOIN public.institution_connections c ON c.application_id=i.school AND c.campus_id=i.campus
   JOIN public.institution_profiles p ON p.application_id=i.school AND p.scope=origin
   JOIN public.campus_memberships m ON m.institution_id=i.campus AND m.user_id=actor
   JOIN public.campus_institution_domains d ON d.institution_id=i.campus AND d.domain=m.verified_email_domain AND d.enabled
   WHERE i.id=target AND c.scope=origin AND public.institution_matches(i.school,i.campus) AND i.revoked_at IS NULL
    AND m.status='active' AND m.affiliation_type='student' FOR SHARE OF i,c,p,m,d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 IF op='applySponsored' AND available AND data->'consent'='true'::jsonb THEN
  INSERT INTO public.sponsored_applications(intake,student,subject,experience) VALUES(target,actor,btrim(data->>'subject'),btrim(data->>'experience'));
 ELSIF op='withdrawSponsored' THEN
  UPDATE public.sponsored_applications SET status='withdrawn',changed_at=clock_timestamp() WHERE intake=target AND student=actor AND status IN ('pending','shortlisted');
  IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
 ELSE RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409'; END IF;
 RETURN '{"saved":true}'::jsonb;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Already submitted' USING ERRCODE='P0409';
END;
$$;
REVOKE ALL ON FUNCTION public.sponsored_retire(),public.sponsored_admin(text,bigint,integer,text,uuid,text,bigint),public.sponsored_school(text,text,text,jsonb),public.sponsored_student(text,bigint,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.sponsored_admin(text,bigint,integer,text,uuid,text,bigint),public.sponsored_school(text,text,text,jsonb),public.sponsored_student(text,bigint,text,jsonb) TO tulinkup_backend;
COMMIT;

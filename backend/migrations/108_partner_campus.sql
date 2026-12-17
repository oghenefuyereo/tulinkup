BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.campus_partner_resources(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 campus_id bigint NOT NULL REFERENCES public.campus_institutions(id),author_id uuid NOT NULL REFERENCES public.institution_staff(id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 2 AND 120),url text NOT NULL CHECK(url LIKE 'https://%' AND octet_length(url)<=1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),removed_at timestamptz
);
CREATE INDEX campus_partner_links ON public.campus_partner_resources(owner_id,campus_id,created_at DESC) WHERE removed_at IS NULL;
CREATE TABLE public.campus_partner_questions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES public.institution_profiles(application_id),
 campus_id bigint NOT NULL,student_id bigint NOT NULL,question text NOT NULL CHECK(length(btrim(question)) BETWEEN 5 AND 600),
 consent boolean NOT NULL DEFAULT false,shared boolean NOT NULL DEFAULT false,
 answer text CHECK(length(btrim(answer)) BETWEEN 2 AND 1200),answered_by uuid REFERENCES public.institution_staff(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),removed_at timestamptz,
 FOREIGN KEY(student_id,campus_id) REFERENCES public.campus_memberships(user_id,institution_id) ON DELETE CASCADE,
 CHECK(NOT shared OR (consent AND answer IS NOT NULL))
);
CREATE INDEX campus_partner_inbox ON public.campus_partner_questions(owner_id,campus_id,created_at DESC) WHERE removed_at IS NULL;
CREATE INDEX campus_partner_limit ON public.campus_partner_questions(student_id,created_at);
ALTER TABLE public.campus_partner_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_partner_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.campus_partner_resources,public.campus_partner_questions FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.partner_content_retire() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='institution_connections' THEN
  UPDATE public.campus_partner_resources SET removed_at=clock_timestamp() WHERE owner_id=OLD.application_id AND campus_id=OLD.campus_id AND removed_at IS NULL;
  UPDATE public.campus_partner_questions SET removed_at=clock_timestamp(),shared=false WHERE owner_id=OLD.application_id AND campus_id=OLD.campus_id AND removed_at IS NULL;
 ELSE
  UPDATE public.campus_partner_questions SET removed_at=clock_timestamp(),shared=false WHERE student_id=OLD.user_id AND campus_id=OLD.institution_id AND removed_at IS NULL;
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER partner_disconnect AFTER DELETE ON public.institution_connections FOR EACH ROW EXECUTE FUNCTION public.partner_content_retire();
CREATE TRIGGER partner_leave AFTER UPDATE OF status,affiliation_type ON public.campus_memberships FOR EACH ROW
 WHEN(NEW.status<>'active' OR NEW.affiliation_type<>'student') EXECUTE FUNCTION public.partner_content_retire();

-- Directory publication is separate from granting access to student records.
CREATE FUNCTION public.partner_directory(origin text,actor bigint,ver integer,proof text,aid uuid,student_domain text,country text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p public.institution_profiles%ROWTYPE; cid bigint; kind text;
BEGIN
 IF public.administrator_governor(actor,ver,proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.institution_profiles WHERE scope=origin AND application_id=aid AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 IF student_domain IS NULL OR country IS NULL OR country !~ '^[A-Z]{2}$' OR length(student_domain)>253
 OR student_domain !~ '^[a-z0-9-]+([.][a-z0-9-]+)+$'
 OR NOT (student_domain=p.domain OR right(student_domain,length(p.domain)+1)='.'||p.domain)
 THEN RAISE EXCEPTION 'Invalid directory entry' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.institution_connections WHERE application_id=aid)
 OR EXISTS(SELECT FROM public.campus_institution_domains d WHERE d.domain=p.domain OR right(d.domain,length(p.domain)+1)='.'||p.domain)
 OR EXISTS(SELECT FROM public.campus_institutions i WHERE lower(i.name)=lower(p.display_name))
 THEN RAISE EXCEPTION 'Existing campus' USING ERRCODE='P0409'; END IF;
 SELECT CASE details->>'type' WHEN 'University' THEN 'university' WHEN 'College' THEN 'college' ELSE 'other' END INTO kind FROM public.institution_applications WHERE id=aid;
 INSERT INTO public.campus_institutions(name,slug,country_code,institution_type) VALUES(p.display_name,'campus-'||aid::text,country,kind) RETURNING id INTO cid;
 INSERT INTO public.campus_institution_domains(institution_id,domain) VALUES(cid,student_domain);
 INSERT INTO public.institution_onboarding_events(application_id,actor_id,operation,reason) VALUES(aid,actor,'directory',student_domain);
 RETURN jsonb_build_object('id',cid::text);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Domain taken' USING ERRCODE='P0409';
END;
$$;

CREATE FUNCTION public.partner_student(origin text,actor bigint,op text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE cid bigint; aid uuid; result jsonb; entries jsonb; pos integer:=coalesce((data->>'offset')::integer,0);
BEGIN
 IF NOT EXISTS(SELECT FROM public.users WHERE id=actor AND role='student' AND account_status='active' AND email_verified_at IS NOT NULL)
 THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF op='resolve' THEN
  SELECT jsonb_build_object('id',i.id::text,'name',i.name,'countryCode',i.country_code,
    'partner',EXISTS(SELECT FROM public.institution_connections c WHERE c.scope=origin AND c.campus_id=i.id AND public.institution_matches(c.application_id,i.id)))
   INTO result FROM public.campus_institutions i JOIN public.campus_institution_domains d ON d.institution_id=i.id
   WHERE d.domain=data->>'domain' AND d.enabled AND i.enabled;
  RETURN jsonb_build_object('match',result);
 END IF;
 IF op='partners' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id::text,'name',p.display_name,'color',p.color,
   'member',m.affiliation_type='student') ORDER BY i.name),'[]') INTO result
   FROM public.campus_memberships m JOIN public.campus_institutions i ON i.id=m.institution_id
   JOIN public.institution_connections c ON c.campus_id=i.id JOIN public.institution_profiles p ON p.application_id=c.application_id
   JOIN public.campus_institution_domains d ON d.institution_id=i.id AND d.domain=m.verified_email_domain
   WHERE m.user_id=actor AND m.status='active' AND c.scope=origin AND p.scope=origin AND d.enabled AND public.institution_matches(c.application_id,i.id);
  RETURN jsonb_build_object('items',result);
 END IF;
 cid:=(data->>'campus')::bigint;
 SELECT c.application_id INTO aid FROM public.institution_connections c JOIN public.institution_profiles p USING(application_id)
  JOIN public.campus_memberships m ON m.institution_id=c.campus_id
  JOIN public.campus_institution_domains d ON d.institution_id=m.institution_id AND d.domain=m.verified_email_domain
  WHERE c.scope=origin AND p.scope=origin AND c.campus_id=cid AND public.institution_matches(c.application_id,cid)
   AND d.enabled AND m.status='active' AND m.affiliation_type='student' AND m.user_id=actor FOR SHARE OF c,p,m,d;
 IF NOT FOUND THEN RAISE EXCEPTION 'Campus unavailable' USING ERRCODE='P0404'; END IF;
 IF op='withdraw' THEN
  UPDATE public.campus_partner_questions SET removed_at=clock_timestamp(),shared=false WHERE owner_id=aid AND campus_id=cid AND student_id=actor AND id=(data->>'id')::uuid AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('saved',true);
 END IF;
 IF op='ask' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('partner-questions:'||actor,0));
  IF (SELECT count(*) FROM public.campus_partner_questions WHERE student_id=actor AND created_at>clock_timestamp()-interval '1 hour')>=5
   THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0429'; END IF;
  INSERT INTO public.campus_partner_questions(owner_id,campus_id,student_id,question,consent)
   VALUES(aid,cid,actor,btrim(data->>'question'),(data->>'consent')::boolean);
  RETURN jsonb_build_object('saved',true);
 END IF;
 IF op='hub' AND pos BETWEEN 0 AND 100000 THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO entries FROM (
   SELECT id,question,answer,shared,student_id=actor AS mine,created_at FROM public.campus_partner_questions
   WHERE owner_id=aid AND campus_id=cid AND removed_at IS NULL AND (student_id=actor OR shared)
   ORDER BY created_at DESC,id LIMIT 16 OFFSET pos) q;
  SELECT jsonb_build_object('name',display_name,'summary',summary,'color',color,'logo',logo,
    'resources',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'url',r.url) ORDER BY r.created_at DESC),'[]') FROM public.campus_partner_resources r WHERE r.owner_id=aid AND r.campus_id=cid AND r.removed_at IS NULL),
    'items',entries-15,'more',jsonb_array_length(entries)>15) INTO result FROM public.institution_profiles WHERE application_id=aid;
  RETURN result;
 END IF;
 RAISE EXCEPTION 'Bad operation' USING ERRCODE='22023';
END;
$$;

CREATE FUNCTION public.partner_manage(origin text,op text,proof text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE aid uuid; staff uuid; cid bigint; obj uuid; result jsonb; pos integer:=coalesce((data->>'offset')::integer,0);
BEGIN
 PERFORM public.institution_portal(origin,'overview',proof,'{}');
 SELECT s.application_id,s.id,c.campus_id INTO aid,staff,cid FROM public.institution_sessions k
  JOIN public.institution_staff s ON s.id=k.staff_id JOIN public.institution_connections c ON c.application_id=s.application_id
  WHERE k.digest=proof AND c.scope=origin AND public.institution_matches(s.application_id,c.campus_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409'; END IF;
 IF op='resources' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'url',url) ORDER BY created_at DESC),'[]') INTO result
   FROM public.campus_partner_resources WHERE owner_id=aid AND campus_id=cid AND removed_at IS NULL;
  RETURN jsonb_build_object('items',result,'more',false);
 ELSIF op='questions' AND pos BETWEEN 0 AND 100000 THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO result FROM (
   SELECT id,question,consent,answer,shared,created_at FROM public.campus_partner_questions WHERE owner_id=aid AND campus_id=cid AND removed_at IS NULL
   ORDER BY created_at DESC,id LIMIT 21 OFFSET pos) q;
  RETURN jsonb_build_object('items',result-20,'more',jsonb_array_length(result)>20);
 ELSIF op='resource' THEN
  IF (SELECT count(*) FROM public.campus_partner_resources WHERE owner_id=aid AND campus_id=cid AND removed_at IS NULL)>=30
   THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0409'; END IF;
  INSERT INTO public.campus_partner_resources(owner_id,campus_id,author_id,title,url) VALUES(aid,cid,staff,btrim(data->>'title'),data->>'url') RETURNING id INTO obj;
 ELSIF op='unlist' THEN
  UPDATE public.campus_partner_resources SET removed_at=clock_timestamp() WHERE owner_id=aid AND campus_id=cid AND id=(data->>'id')::uuid AND removed_at IS NULL RETURNING id INTO obj;
 ELSIF op='answer' THEN
  UPDATE public.campus_partner_questions SET answer=btrim(data->>'answer'),answered_by=staff,shared=(data->>'shared')::boolean
    WHERE owner_id=aid AND campus_id=cid AND id=(data->>'id')::uuid AND removed_at IS NULL AND answer IS NULL
    AND (consent OR data->>'shared'='false') RETURNING id INTO obj;
 ELSIF op='hide' THEN
  UPDATE public.campus_partner_questions SET shared=false WHERE owner_id=aid AND campus_id=cid AND id=(data->>'id')::uuid AND shared AND removed_at IS NULL RETURNING id INTO obj;
 ELSE RAISE EXCEPTION 'Bad operation' USING ERRCODE='22023';
 END IF;
 IF obj IS NULL THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
 INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation,reason) VALUES(aid,staff,op,obj::text);
 RETURN jsonb_build_object('saved',true);
END;
$$;
REVOKE ALL ON FUNCTION public.partner_content_retire(),public.partner_directory(text,bigint,integer,text,uuid,text,text),
 public.partner_student(text,bigint,text,jsonb),public.partner_manage(text,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.partner_directory(text,bigint,integer,text,uuid,text,text),
 public.partner_student(text,bigint,text,jsonb),public.partner_manage(text,text,text,jsonb) TO tulinkup_backend;
COMMIT;

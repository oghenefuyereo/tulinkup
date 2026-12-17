BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.sponsored_listings(
 application_id uuid PRIMARY KEY REFERENCES public.sponsored_applications(id) ON DELETE CASCADE,
 listing_id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 subject text NOT NULL CHECK(length(btrim(subject)) BETWEEN 2 AND 100),
 school_url text NOT NULL CHECK(length(school_url)<=1000 AND school_url LIKE 'https://%'),
 confirmed_by uuid NOT NULL REFERENCES public.institution_staff(id),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(), visible boolean NOT NULL DEFAULT false
);
ALTER TABLE public.sponsored_listings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sponsored_listings FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.sponsored_school_listing(origin text,op text,proof text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE page jsonb; entries jsonb; staff_key uuid; school_key uuid; school_domain text; target uuid:=(data->>'id')::uuid;
 link text:=data->>'url'; host_name text; listing uuid;
BEGIN
 page:=public.sponsored_school(origin,'sponsored',proof,jsonb_build_object('offset',coalesce((data->>'offset')::int,0)));
 IF op='sponsored' THEN
  SELECT coalesce(jsonb_agg(x.item||jsonb_build_object('listing',CASE WHEN l.listing_id IS NOT NULL THEN
   jsonb_build_object('id',l.listing_id,'subject',l.subject,'url',l.school_url,'visible',l.visible) END) ORDER BY x.n),'[]')
  INTO entries FROM jsonb_array_elements(page->'items') WITH ORDINALITY x(item,n)
  LEFT JOIN public.sponsored_listings l ON l.application_id=(x.item->>'id')::uuid;
  RETURN page||jsonb_build_object('items',entries);
 END IF;
 IF page->>'intake' IS NULL OR page->>'intake' IS DISTINCT FROM data->>'intake' THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
 SELECT s.id,p.application_id,p.domain INTO staff_key,school_key,school_domain
 FROM public.institution_sessions k JOIN public.institution_staff s ON s.id=k.staff_id
 JOIN public.institution_profiles p ON p.application_id=s.application_id
 WHERE k.digest=proof AND s.is_primary AND p.scope=origin AND p.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 PERFORM FROM public.sponsored_applications a JOIN public.sponsored_intakes i ON i.id=a.intake
 WHERE a.id=target AND a.intake=(page->>'intake')::uuid AND i.school=school_key AND a.status='shortlisted' FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
 IF op='confirmTutor' THEN
  host_name:=split_part(substr(link,9),'/',1);
  IF link IS NULL OR link !~ '^https://[a-z0-9.-]+/[^[:space:]?#]*$' OR length(link)>1000 OR
     NOT (host_name=school_domain OR right(host_name,length(school_domain)+1)='.'||school_domain)
    THEN RAISE EXCEPTION 'Use a public page on the school domain' USING ERRCODE='22023'; END IF;
  INSERT INTO public.sponsored_listings(application_id,subject,school_url,confirmed_by)
   VALUES(target,btrim(data->>'subject'),link,staff_key) RETURNING listing_id INTO listing;
 ELSIF op='removeTutor' THEN
  DELETE FROM public.sponsored_listings WHERE application_id=target AND listing_id=(data->>'listing')::uuid RETURNING listing_id INTO listing;
  IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
 ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';END IF;
 INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation,reason) VALUES(school_key,staff_key,op,listing::text);
 RETURN '{"saved":true}'::jsonb;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Already confirmed' USING ERRCODE='P0409';
END;
$$;

CREATE FUNCTION public.sponsored_student_listing(origin text,actor bigint,op text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE page jsonb; entries jsonb; cid bigint; pos integer; term text; target uuid;
BEGIN
 IF op='directory' THEN
  cid:=(data->>'campus')::bigint;pos:=(data->>'offset')::int;term:=lower(btrim(data->>'search'));
  IF pos IS NULL OR pos NOT BETWEEN 0 AND 20000 OR term IS NULL OR length(term)>100 THEN RAISE EXCEPTION 'Invalid search' USING ERRCODE='22023';END IF;
  PERFORM FROM public.campus_memberships m JOIN public.users u ON u.id=m.user_id
   JOIN public.campus_institutions b ON b.id=m.institution_id AND b.enabled
   JOIN public.campus_institution_domains d ON d.institution_id=b.id AND d.domain=m.verified_email_domain AND d.enabled
   WHERE m.user_id=actor AND m.institution_id=cid AND m.status='active' AND m.affiliation_type='student'
    AND u.account_status='active' AND u.role='student' AND u.email_verified_at IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY lower(t.name),t.id),'[]') INTO entries FROM (
   SELECT l.listing_id AS id,u.full_name AS name,l.subject,l.school_url AS url,a.student=actor AS mine
   FROM public.sponsored_listings l JOIN public.sponsored_applications a ON a.id=l.application_id
   JOIN public.sponsored_intakes i ON i.id=a.intake AND i.revoked_at IS NULL
   JOIN public.institution_connections c ON c.application_id=i.school AND c.campus_id=i.campus AND c.scope=origin
   JOIN public.institution_profiles p ON p.application_id=i.school AND p.scope=origin AND p.status='active'
   JOIN public.campus_memberships m ON m.user_id=a.student AND m.institution_id=i.campus
   JOIN public.campus_institution_domains d ON d.institution_id=i.campus AND d.domain=m.verified_email_domain AND d.enabled
   JOIN public.users u ON u.id=a.student
   WHERE i.campus=cid AND public.institution_matches(i.school,cid) AND l.visible AND a.status='shortlisted'
    AND m.status='active' AND m.affiliation_type='student' AND u.account_status='active' AND u.role='student' AND u.email_verified_at IS NOT NULL
    AND (strpos(lower(u.full_name),term)>0 OR strpos(lower(l.subject),term)>0)
    AND NOT EXISTS(SELECT FROM public.user_blocks b WHERE (b.blocker_id=actor AND b.blocked_id=a.student) OR (b.blocked_id=actor AND b.blocker_id=a.student))
   ORDER BY lower(u.full_name),l.listing_id LIMIT 21 OFFSET pos) t;
  RETURN jsonb_build_object('items',entries-20,'more',jsonb_array_length(entries)>20);
 END IF;
 page:=public.sponsored_student(origin,actor,'opportunities','{}');
 IF op='opportunities' THEN
  SELECT coalesce(jsonb_agg(x.item||jsonb_build_object('listing',CASE WHEN l.listing_id IS NOT NULL THEN
    jsonb_build_object('id',l.listing_id,'subject',l.subject,'url',l.school_url,'visible',l.visible) END) ORDER BY x.n),'[]')
   INTO entries FROM jsonb_array_elements(page->'items') WITH ORDINALITY x(item,n)
   LEFT JOIN public.sponsored_applications a ON a.intake=(x.item->>'id')::uuid AND a.student=actor AND a.status='shortlisted'
   LEFT JOIN public.sponsored_listings l ON l.application_id=a.id;
  RETURN page||jsonb_build_object('items',entries);
 END IF;
 IF op='visibility' AND jsonb_typeof(data->'visible')='boolean' THEN
  UPDATE public.sponsored_listings l SET visible=(data->>'visible')::boolean FROM public.sponsored_applications a
   WHERE a.id=l.application_id AND a.student=actor AND a.status='shortlisted' AND l.listing_id=(data->>'listing')::uuid
   AND EXISTS(SELECT FROM jsonb_array_elements(page->'items') x WHERE x->>'id'=a.intake::text) RETURNING l.listing_id INTO target;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
  RETURN '{"saved":true}'::jsonb;
 END IF;
 RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';
END;
$$;
REVOKE ALL ON FUNCTION public.sponsored_student_listing(text,bigint,text,jsonb),public.sponsored_school_listing(text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.sponsored_student_listing(text,bigint,text,jsonb),public.sponsored_school_listing(text,text,text,jsonb) TO tulinkup_backend;
COMMIT;

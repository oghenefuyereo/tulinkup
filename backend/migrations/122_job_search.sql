BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.hiring_alerts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),scope text NOT NULL,student bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 criteria jsonb NOT NULL, enabled boolean NOT NULL DEFAULT true, since_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(scope,student,criteria));
CREATE TABLE public.hiring_digests(
 scope text NOT NULL,student bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 due timestamptz NOT NULL DEFAULT now(), cursor_at timestamptz NOT NULL DEFAULT '-infinity',
 delivery uuid UNIQUE, lease uuid, cutoff timestamptz, attempts integer NOT NULL DEFAULT 0, PRIMARY KEY(scope,student));
CREATE INDEX hiring_digest_due ON public.hiring_digests(scope,due);
CREATE INDEX hiring_recent_jobs ON public.hiring_jobs(scope,created DESC,id) WHERE NOT closed;
ALTER TABLE public.hiring_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hiring_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hiring_alerts,public.hiring_digests FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
CREATE FUNCTION public.hiring_matches(z public.hiring_jobs,viewer_id bigint,f jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT NOT z.closed AND z.deadline>now() AND public.hiring_available(z,viewer_id)
 AND CASE f->>'filter'
 WHEN 'campus' THEN z.school IS NOT NULL OR EXISTS(
   SELECT FROM public.hiring_partners hp JOIN public.institution_connections ic ON ic.application_id=hp.school
   WHERE hp.company=z.company AND hp.accepted AND ic.scope=z.scope AND public.peer_current(ic.campus_id,viewer_id) AND public.institution_matches(hp.school,ic.campus_id))
 WHEN 'placements' THEN z.info->>'type' IN ('Internship','Co-op') ELSE true END
 AND strpos(lower(concat_ws(' ',z.org,z.info->>'title',z.info->>'location',z.info->>'description')),lower(coalesce(f->>'query','')))>0
 AND strpos(lower(coalesce(z.info->>'location','')),lower(coalesce(f->>'location','')))>0
 AND (coalesce(f->>'type','')='' OR z.info->>'type'=f->>'type')
 AND (coalesce(f->>'arrangement','')='' OR z.info->>'arrangement'=f->>'arrangement')
 AND (coalesce(f->>'days','')='' OR z.created>=now()-make_interval(days=>nullif(f->>'days','')::int))
$$;
REVOKE ALL ON FUNCTION public.hiring_matches(public.hiring_jobs,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE OR REPLACE FUNCTION public.hiring_api(sc text,mode_key text,who bigint,ver int,proof text,op text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 batch public.hiring_digests%ROWTYPE;
 draft_row public.hiring_drafts%ROWTYPE;
 e public.hiring_employers%ROWTYPE; j public.hiring_jobs%ROWTYPE; a public.hiring_candidates%ROWTYPE;
 mail public.hiring_events%ROWTYPE; cid bigint; aid uuid; firm uuid; person text; organisation text;
 target uuid:=(d->>'id')::uuid; page_no int:=coalesce((d->>'page')::int,0); rows_out jsonb;
 choice text:=d->>'state'; viewer text; contact text; token_id uuid; stamp timestamptz; profile_data jsonb;
BEGIN
 IF sc IS NULL OR length(sc)<8 OR page_no NOT BETWEEN 0 AND 10000 THEN RAISE EXCEPTION 'Input' USING ERRCODE='22023'; END IF;
 IF mode_key='web' THEN
  IF op='job' THEN
   SELECT * INTO j FROM public.hiring_jobs WHERE id=target AND scope=sc AND company IS NOT NULL AND school IS NULL
    AND web_visible AND NOT closed AND deadline>now();
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
   firm:=j.company;
  ELSIF op IN ('company','logo') THEN firm:=target;
  ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
  SELECT * INTO e FROM public.hiring_employers WHERE id=firm AND scope=sc AND state='approved' AND web_visible;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
  IF op='logo' THEN
   IF e.web_logo IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
   RETURN jsonb_build_object('logo',e.web_logo);
  END IF;
  profile_data:=jsonb_build_object('id',firm,'name',e.profile->>'name','website',e.profile->>'website',
    'about',e.web_profile->>'about','industry',e.web_profile->>'industry','location',e.web_profile->>'location',
    'logo',e.web_logo IS NOT NULL,'revision',e.web_revision);
  IF op='job' THEN
   RETURN jsonb_build_object('id',j.id,'company',profile_data,'deadline',j.deadline,'info',jsonb_build_object(
    'title',j.info->>'title','description',j.info->>'description','location',j.info->>'location','pay',j.info->>'pay',
    'type',j.info->>'type','arrangement',j.info->>'arrangement'));
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT z.id,z.info->>'title' AS title,z.info->>'location' AS location,z.info->>'type' AS kind,
     z.info->>'arrangement' AS arrangement,z.info->>'pay' AS pay,z.deadline
    FROM public.hiring_jobs z WHERE z.company=firm AND z.scope=sc AND z.school IS NULL
     AND z.web_visible AND NOT z.closed AND z.deadline>now() ORDER BY z.created DESC,z.id LIMIT 11 OFFSET page_no*10) t;
  RETURN jsonb_build_object('company',profile_data,'items',rows_out-10,'more',jsonb_array_length(rows_out)>10);
 END IF;
 IF mode_key='digest' THEN
  IF op='finish' THEN
   UPDATE public.hiring_digests SET lease=NULL,
    cursor_at=CASE WHEN d->>'sent'='true' OR attempts>=5 THEN cutoff ELSE cursor_at END,
    due=now()+CASE WHEN d->>'sent'='true' THEN interval '1 day' ELSE interval '5 minutes'*attempts END,
    delivery=CASE WHEN d->>'sent'='true' OR attempts>=5 THEN NULL ELSE delivery END,
    attempts=CASE WHEN d->>'sent'='true' OR attempts>=5 THEN 0 ELSE attempts END
    WHERE scope=sc AND delivery=target AND lease=(d->>'lease')::uuid AND due>now();
   RETURN jsonb_build_object('saved',FOUND);
  END IF;
  IF op IS DISTINCT FROM 'claim' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT * INTO batch FROM public.hiring_digests WHERE scope=sc AND due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN '{}'; END IF;
  SELECT email INTO contact FROM public.users WHERE id=batch.student AND role='student' AND account_status='active' AND email_verified_at IS NOT NULL;
  stamp:=CASE WHEN batch.delivery IS NULL THEN clock_timestamp()-interval '1 minute' ELSE batch.cutoff END;
  IF contact IS NULL OR batch.attempts>=5 OR NOT EXISTS(
   SELECT FROM public.hiring_alerts h JOIN public.hiring_jobs z ON z.scope=h.scope
   WHERE h.scope=sc AND h.student=batch.student AND h.enabled AND z.created>greatest(batch.cursor_at,h.since_at)
    AND z.created<=stamp AND public.hiring_matches(z,h.student,h.criteria)
    AND NOT EXISTS(SELECT FROM public.hiring_candidates x WHERE x.job=z.id AND x.student=h.student)
  ) THEN
   UPDATE public.hiring_digests SET due=now()+interval '15 minutes',delivery=NULL,lease=NULL,attempts=0,cursor_at=stamp
   WHERE scope=sc AND student=batch.student;
   RETURN '{"skip":true}';
  END IF;
  UPDATE public.hiring_digests SET delivery=coalesce(delivery,gen_random_uuid()),lease=gen_random_uuid(),cutoff=stamp,
   attempts=attempts+1,due=now()+interval '3 minutes' WHERE scope=sc AND student=batch.student RETURNING * INTO batch;
  RETURN jsonb_build_object('id',batch.delivery,'lease',batch.lease,'to',contact);
 END IF;
 IF mode_key='mail' THEN
  IF op='finish' THEN
   UPDATE public.hiring_events SET delivered=(d->>'sent')::boolean,lease=NULL,
    destination=CASE WHEN d->>'sent'='true' OR attempts>=5 THEN NULL ELSE destination END,
    due=now()+interval '2 minutes' * attempts WHERE id=target AND scope=sc AND lease=(d->>'lease')::uuid;
   RETURN jsonb_build_object('saved',FOUND);
  END IF;
  DELETE FROM public.hiring_limits WHERE scope=sc AND window_at<now()-interval '2 hours';
  DELETE FROM public.hiring_employers WHERE scope=sc AND state='new' AND password_digest IS NULL AND expires<now()-interval '1 day' AND coalesce(until_at,now()-interval '1 day')<now() AND NOT EXISTS(SELECT FROM public.hiring_drafts hd WHERE hd.company=hiring_employers.id);
  UPDATE public.hiring_candidates x SET resume=NULL,details=NULL,secret=NULL,interview=NULL,note=NULL
   FROM public.hiring_jobs z WHERE z.id=x.job AND z.scope=sc AND z.deadline<now()-interval '90 days' AND x.details IS NOT NULL;
  SELECT * INTO mail FROM public.hiring_events WHERE scope=sc AND destination IS NOT NULL AND due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN '{}';END IF;
  IF mail.kind IN ('shortlisted','interview','hired','declined','school_application','company_application') AND NOT EXISTS(
   SELECT FROM public.hiring_candidates x JOIN public.hiring_jobs z ON z.id=x.job JOIN public.users u ON u.id=x.student
   WHERE x.id=mail.subject_id AND z.scope=sc AND x.details IS NOT NULL AND public.hiring_available(z,x.student) AND u.account_status='active'
    AND u.email_verified_at IS NOT NULL AND CASE WHEN mail.kind='school_application' THEN EXISTS(SELECT FROM public.institution_staff ist WHERE ist.application_id=z.school AND ist.email=mail.destination AND ist.is_primary AND ist.revoked_at IS NULL)
    WHEN mail.kind='company_application' THEN EXISTS(SELECT FROM public.hiring_employers he WHERE he.id=z.company AND he.email=mail.destination)
    ELSE u.email=mail.destination AND x.stage=mail.kind END
  ) THEN UPDATE public.hiring_events SET destination=NULL WHERE id=mail.id;RETURN '{"skip":true}';END IF;
  IF mail.attempts>=5 THEN UPDATE public.hiring_events SET destination=NULL WHERE id=mail.id;RETURN '{}';END IF;
  UPDATE public.hiring_events SET attempts=attempts+1,lease=gen_random_uuid(),due=now()+interval '5 minutes' WHERE id=mail.id RETURNING * INTO mail;
  RETURN jsonb_build_object('id',mail.id,'lease',mail.lease,'to',mail.destination,'kind',mail.kind);
 ELSIF mode_key='employer' THEN
  -- Only the service calls these internal operations. Do not expose them as HTTP actions.
  IF op IN ('checkLink','passwordLookup') THEN
   IF NOT public.hiring_limit(sc,'pw-ip:'||(d->>'ip'),60) OR
      NOT public.hiring_limit(sc,op||':mail:'||(d->>'hash'),12) THEN
    RETURN '{"limited":true}';
   END IF;
   IF op='checkLink' THEN
    RETURN jsonb_build_object('valid',EXISTS(SELECT FROM public.hiring_employers
     WHERE scope=sc AND email=d->>'email' AND challenge=proof AND expires>now() AND state<>'suspended'));
   END IF;
   SELECT * INTO e FROM public.hiring_employers WHERE scope=sc AND email=d->>'email' AND state<>'suspended';
   RETURN jsonb_build_object('digest',e.password_digest);
  ELSIF op IN ('passwordFinish','setPasswordFinish') THEN
   IF coalesce(d->>'next','') !~ '^[0-9a-f]{64}$' OR coalesce(d->>'digest','') !~ '^s1:[0-9a-f]{32}:[0-9a-f]{128}$' THEN
    RAISE EXCEPTION 'Invalid login' USING ERRCODE='42501';
   END IF;
   UPDATE public.hiring_employers SET password_digest=d->>'digest',session_hash=d->>'next',
    until_at=now()+interval '1 hour',challenge=NULL
    WHERE scope=sc AND email=d->>'email' AND state<>'suspended' AND
     ((op='setPasswordFinish' AND challenge=proof AND expires>now()) OR
      (op='passwordFinish' AND password_digest=d->>'digest'));
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid login' USING ERRCODE='42501'; END IF;
   RETURN '{"saved":true}';
  END IF;
  IF op='request' THEN
   IF NOT public.hiring_limit(sc,'ip:'||(d->>'ip'),15) OR NOT public.hiring_limit(sc,'address:'||(d->>'hash'),4) THEN RETURN '{}';END IF;
   INSERT INTO public.hiring_employers AS t(scope,email,challenge,expires) VALUES(sc,d->>'email',proof,now()+interval '10 minutes')
    ON CONFLICT(scope,email) DO UPDATE SET challenge=excluded.challenge,expires=excluded.expires WHERE t.expires IS NULL OR t.expires<now()+interval '9 minutes' RETURNING * INTO e;
   IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
   RETURN jsonb_build_object('to',e.email);
  ELSIF op='exchange' THEN
   UPDATE public.hiring_employers SET challenge=NULL,session_hash=d->>'next',until_at=now()+interval '1 hour'
    WHERE scope=sc AND challenge=proof AND expires>now() RETURNING * INTO e;
   IF NOT FOUND THEN RAISE EXCEPTION 'Expired' USING ERRCODE='42501';END IF;
   RETURN '{"saved":true}';
  END IF;
  SELECT * INTO e FROM public.hiring_employers WHERE session_hash=proof AND scope=sc AND until_at>now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF op='logout' THEN UPDATE public.hiring_employers SET session_hash=NULL WHERE id=e.id;RETURN '{}'; END IF;
  IF op='account' THEN RETURN jsonb_build_object('email',e.email,'hasPassword',e.password_digest IS NOT NULL,'state',e.state,'profile',e.profile,'revision',e.revision,'reason',e.reason);END IF;
  IF op='register' AND e.state IN ('new','declined','pending') AND e.revision=(d->>'revision')::int THEN
   IF lower(split_part(e.email,'@',2)) IS DISTINCT FROM d->>'domain' THEN RAISE EXCEPTION 'Domain' USING ERRCODE='22023'; END IF;
   UPDATE public.hiring_employers SET profile=d->'profile',state='pending',reason=NULL,changed=now(),revision=revision+1 WHERE id=e.id;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'registered',e.id,e.id::text);
   RETURN '{"saved":true}';
  END IF;
  -- Drafts belong only to the employer authenticated by the session above.
  IF op IN ('drafts','createDraft','editDraft','deleteDraft','publishDraft') THEN
   IF e.state='suspended' OR (op='publishDraft' AND e.state<>'approved') THEN
    RAISE EXCEPTION 'Approval required' USING ERRCODE='42501';
   END IF;
   IF op='drafts' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.changed DESC,t.id),'[]') INTO rows_out FROM
     (SELECT id,revision,info,deadline,changed FROM public.hiring_drafts WHERE company=e.id
      ORDER BY changed DESC,id LIMIT 11 OFFSET page_no*10) t;
    RETURN jsonb_build_object('items',rows_out-10,'more',jsonb_array_length(rows_out)>10);
   END IF;
   IF op IN ('createDraft','editDraft') AND
      (coalesce(length(btrim(d#>>'{info,title}')),0) NOT BETWEEN 3 AND 110 OR
       coalesce(d#>>'{info,type}','') NOT IN ('Full-time','Part-time','Internship','Co-op','Contract') OR
       coalesce(d#>>'{info,arrangement}','') NOT IN ('On-site','Hybrid','Remote')) THEN
    RAISE EXCEPTION 'Draft details' USING ERRCODE='22023';
   END IF;
   IF op='createDraft' THEN
    IF (SELECT count(*) FROM public.hiring_drafts WHERE company=e.id)>=50 OR EXISTS(SELECT FROM public.hiring_jobs WHERE id=target) THEN
     RAISE EXCEPTION 'Draft limit or duplicate' USING ERRCODE='P0409';
    END IF;
    INSERT INTO public.hiring_drafts(id,company,info,deadline) VALUES(target,e.id,d->'info',(d->>'deadline')::timestamptz);
    RETURN jsonb_build_object('saved',true,'id',target,'revision',1);
   END IF;
   SELECT * INTO draft_row FROM public.hiring_drafts WHERE company=e.id AND id=target FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='P0404';END IF;
   IF draft_row.revision IS DISTINCT FROM (d->>'revision')::int THEN RAISE EXCEPTION 'Draft changed' USING ERRCODE='P0409';END IF;
   IF op='editDraft' THEN
    UPDATE public.hiring_drafts SET info=d->'info',deadline=(d->>'deadline')::timestamptz,changed=clock_timestamp(),revision=revision+1 WHERE id=target;
    RETURN jsonb_build_object('saved',true,'id',target,'revision',draft_row.revision+1);
   END IF;
   IF op='deleteDraft' THEN
    DELETE FROM public.hiring_drafts WHERE id=target;
    RETURN '{"saved":true}';
   END IF;
   IF draft_row.deadline IS NULL OR draft_row.deadline<=now() OR draft_row.deadline>now()+interval '180 days' OR
      coalesce(length(btrim(draft_row.info->>'description')),0) NOT BETWEEN 30 AND 3500 OR
      coalesce(length(btrim(draft_row.info->>'location')),0) NOT BETWEEN 1 AND 100 OR
      coalesce(length(btrim(draft_row.info->>'pay')),0) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Complete the posting first' USING ERRCODE='22023';
   END IF;
   -- Use only the stored snapshot. Failure of the standard publish path rolls this deletion back.
   d:=jsonb_build_object('id',target,'info',draft_row.info,'deadline',draft_row.deadline);
   DELETE FROM public.hiring_drafts WHERE id=target;
   op:='publish';
  END IF;
  IF e.state<>'approved' THEN RAISE EXCEPTION 'Approval required' USING ERRCODE='42501';END IF;
  IF op='brand' THEN
   RETURN jsonb_build_object('id',e.id,'name',e.profile->>'name','website',e.profile->>'website',
    'profile',e.web_profile,'visible',e.web_visible,'revision',e.web_revision,'logo',e.web_logo);
  ELSIF op='saveBrand' THEN
   IF e.web_revision IS DISTINCT FROM (d->>'revision')::integer THEN RAISE EXCEPTION 'Stale profile' USING ERRCODE='P0409';END IF;
   IF jsonb_typeof(d->'visible') IS DISTINCT FROM 'boolean' OR coalesce(length(btrim(d->>'about')),0) NOT BETWEEN 10 AND 1200
    OR coalesce(length(d->>'industry'),0)>80 OR coalesce(length(d->>'location'),0)>100
    OR coalesce(d->>'image','') NOT IN ('keep','remove','replace')
    OR (d->>'image'='replace' AND (coalesce(length(d->>'logo'),0) NOT BETWEEN 20 AND 180000 OR left(d->>'logo',5)<>'UklGR'))
    THEN RAISE EXCEPTION 'Profile details' USING ERRCODE='22023'; END IF;
   UPDATE public.hiring_employers SET web_profile=jsonb_build_object('about',d->>'about','industry',d->>'industry','location',d->>'location'),
    web_logo=CASE d->>'image' WHEN 'keep' THEN web_logo WHEN 'replace' THEN d->>'logo' ELSE NULL END,
    web_revision=web_revision+1,web_visible=(d->>'visible')::boolean WHERE id=e.id;
   IF NOT (d->>'visible')::boolean THEN
    UPDATE public.hiring_jobs SET web_visible=false,web_revision=web_revision+1 WHERE company=e.id AND web_visible;
   END IF;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'brand_saved',e.id,e.id::text);
   RETURN '{"saved":true}';
  ELSIF op='shareJob' THEN
   IF jsonb_typeof(d->'visible') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Visibility' USING ERRCODE='22023';END IF;
   IF NOT e.web_visible AND (d->>'visible')::boolean THEN RAISE EXCEPTION 'Profile hidden' USING ERRCODE='P0409';END IF;
   UPDATE public.hiring_jobs SET web_visible=(d->>'visible')::boolean,web_revision=web_revision+1
    WHERE id=target AND company=e.id AND school IS NULL AND scope=sc AND NOT closed AND deadline>now() AND web_revision=(d->>'revision')::integer;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409';END IF;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,CASE WHEN (d->>'visible')::boolean THEN 'web_on' ELSE 'web_off' END,target,e.id::text);
   RETURN '{"saved":true}';
  END IF;
  firm:=e.id;organisation:=e.profile->>'name';viewer:=firm::text;contact:=e.email;
 ELSIF mode_key='school' THEN
  IF public.institution_portal(sc,'overview',proof,'{}')->>'primary' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
  SELECT c.application_id,c.campus_id,p.display_name,s.email,s.id::text INTO aid,cid,organisation,contact,viewer FROM public.institution_sessions k
   JOIN public.institution_staff s ON s.id=k.staff_id JOIN public.institution_connections c ON c.application_id=s.application_id
   JOIN public.institution_profiles p ON p.application_id=s.application_id WHERE k.digest=proof AND c.scope=sc AND s.is_primary AND public.institution_matches(c.application_id,c.campus_id) FOR SHARE OF c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 ELSIF mode_key='admin' THEN
  IF public.administrator_governor(who,ver,proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
  IF op='employers' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (SELECT id,email,profile,state,revision,changed FROM public.hiring_employers
    WHERE scope=sc AND state<>'new' ORDER BY (state='pending') DESC,changed DESC,id LIMIT 11 OFFSET page_no*10) t;
  ELSIF op='verify' THEN
   UPDATE public.hiring_employers SET state=choice,reason=d->>'note',reviewer=who,revision=revision+1,changed=now()
    WHERE id=target AND scope=sc AND revision=(d->>'revision')::int AND length(btrim(d->>'note'))>=3 AND
     ((state='pending' AND choice IN ('approved','declined')) OR (state='approved' AND choice='suspended') OR (state='suspended' AND choice='approved')) RETURNING * INTO e;
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
   IF choice='suspended' THEN UPDATE public.hiring_employers SET web_visible=false,web_revision=web_revision+1 WHERE id=e.id; DELETE FROM public.hiring_partners WHERE company=e.id;UPDATE public.hiring_jobs SET closed=true,web_visible=false,web_revision=web_revision+1 WHERE company=e.id; END IF;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref,destination) VALUES(sc,'employer_'||choice,target,who::text,e.email);
   RETURN '{"saved":true}';
  ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 ELSIF mode_key='student' THEN
  SELECT full_name,email INTO person,contact FROM public.users WHERE id=who AND role='student' AND account_status='active' AND email_verified_at IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF op='addAlert' THEN
   PERFORM pg_advisory_xact_lock(who);
   IF d->'consent' IS DISTINCT FROM 'true'::jsonb OR d->>'filter' NOT IN ('all','campus','placements') OR
    NOT (d ?& ARRAY['filter','query','type','location','arrangement','days']) THEN RAISE EXCEPTION 'Check alert' USING ERRCODE='22023';END IF;
   IF (SELECT count(*) FROM public.hiring_alerts WHERE student=who AND scope=sc)>=5 THEN RAISE EXCEPTION 'Limit' USING ERRCODE='P0409';END IF;
   INSERT INTO public.hiring_alerts(scope,student,criteria) VALUES(sc,who,d-'consent');
   INSERT INTO public.hiring_digests(scope,student) VALUES(sc,who) ON CONFLICT DO NOTHING;
   RETURN '{"saved":true}';
  ELSIF op IN ('deleteAlert','pauseAlert','resumeAlert') THEN
   PERFORM pg_advisory_xact_lock(who);
   IF op='deleteAlert' THEN
    DELETE FROM public.hiring_alerts WHERE id=target AND student=who AND scope=sc;
   ELSE
    UPDATE public.hiring_alerts SET enabled=(op='resumeAlert'),since_at=CASE WHEN op='resumeAlert' THEN clock_timestamp() ELSE since_at END
     WHERE id=target AND student=who AND scope=sc AND enabled=(op='pauseAlert');
   END IF;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
   DELETE FROM public.hiring_digests WHERE scope=sc AND student=who AND NOT EXISTS(SELECT FROM public.hiring_alerts WHERE scope=sc AND student=who);
   RETURN '{"saved":true}';
  ELSIF op='alerts' THEN
   RETURN jsonb_build_object('items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'criteria',h.criteria,'enabled',h.enabled) ORDER BY h.since_at DESC),'[]')
     FROM public.hiring_alerts h WHERE h.scope=sc AND h.student=who));
  END IF;
  IF op='profile' THEN RETURN jsonb_build_object('profile',(SELECT info FROM public.hiring_profiles WHERE student=who AND scope=sc));END IF;
  IF op='saveProfile' THEN
   INSERT INTO public.hiring_profiles VALUES(sc,who,d->'profile') ON CONFLICT(scope,student) DO UPDATE SET info=excluded.info;
   RETURN '{"saved":true}';
  END IF;
  IF op='detail' THEN
   SELECT * INTO j FROM public.hiring_jobs z WHERE z.id=target AND z.scope=sc AND NOT z.closed AND z.deadline>now() AND public.hiring_available(z,who);
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
   RETURN jsonb_build_object('id',j.id,'info',j.info,'deadline',j.deadline,'org',j.org,'campus',j.school IS NOT NULL,'shared',j.web_visible,
    'stage',(SELECT stage FROM public.hiring_candidates WHERE job=j.id AND student=who),
    'saved',EXISTS(SELECT FROM public.hiring_saved WHERE student=who AND job=j.id),
    'company',(SELECT jsonb_build_object('id',he.id,'name',he.profile->>'name','website',he.profile->>'website','logo',he.web_logo IS NOT NULL,'revision',he.web_revision,'about',he.web_profile->>'about','industry',he.web_profile->>'industry','location',he.web_profile->>'location') FROM public.hiring_employers he WHERE he.id=j.company AND he.scope=sc AND he.web_visible AND he.state='approved'));
  END IF;
  IF op='browse' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT z.id,z.org,z.info,z.deadline,z.web_visible AS shared,z.school IS NOT NULL AS campus,sv.job IS NOT NULL AS saved,x.stage,
     CASE WHEN z.company IS NOT NULL THEN (SELECT jsonb_build_object('website',profile->>'website','about',CASE WHEN web_visible THEN web_profile->>'about' ELSE profile->>'about' END,
     'id',CASE WHEN web_visible THEN id END,'logo',web_visible AND web_logo IS NOT NULL,'revision',web_revision) FROM public.hiring_employers WHERE id=z.company AND scope=sc) END AS company
    FROM public.hiring_jobs z LEFT JOIN public.hiring_saved sv ON sv.job=z.id AND sv.student=who LEFT JOIN public.hiring_candidates x ON x.job=z.id AND x.student=who
    WHERE z.scope=sc AND public.hiring_matches(z,who,d)
     AND (d->>'filter'<>'saved' OR sv.job IS NOT NULL)
     AND (d->>'filter'<>'matches' OR (x.job IS NULL AND EXISTS(SELECT FROM public.hiring_alerts h WHERE h.scope=sc AND h.student=who AND h.enabled AND z.created>h.since_at AND public.hiring_matches(z,who,h.criteria))))
    ORDER BY CASE WHEN d->>'sort'='deadline' THEN z.deadline END,z.created DESC,z.id LIMIT 11 OFFSET page_no*10) t;
  ELSIF op='mine' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT x.id,z.org,z.info->>'title' AS title,x.stage,x.changed,x.note,x.revision,
     CASE WHEN x.stage='interview' AND l.revoked_at IS NULL AND l.expires_at>now() AND m.status IN ('scheduled','live') AND NOT public.meeting_users_are_blocked(who,m.host_id) AND public.hiring_available(z,who) THEN x.secret END AS invite,
     m.starts_at FROM public.hiring_candidates x JOIN public.hiring_jobs z ON z.id=x.job
     LEFT JOIN public.meeting_invitation_links l ON l.invitation_id=x.interview AND l.scope=sc LEFT JOIN public.meeting_meetings m ON m.meeting_id=l.meeting_id
    WHERE z.scope=sc AND x.student=who AND (d->>'filter'<>'interviews' OR x.stage='interview') ORDER BY x.changed DESC,x.id LIMIT 11 OFFSET page_no*10) t;
  ELSIF op='withdraw' THEN
   UPDATE public.hiring_candidates x SET stage='withdrawn',changed=now(),revision=revision+1,details=NULL,note=NULL,resume=NULL,secret=NULL,interview=NULL
    WHERE x.id=target AND x.student=who AND x.revision=(d->>'revision')::int AND x.stage NOT IN ('withdrawn','declined','hired') AND EXISTS(SELECT FROM public.hiring_jobs z WHERE z.id=x.job AND z.scope=sc);
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'withdrawn',target,who::text);
   RETURN '{"saved":true}';
  ELSIF op IN ('save','apply') THEN
   SELECT * INTO j FROM public.hiring_jobs z WHERE z.id=(d->>'job')::uuid AND z.scope=sc AND NOT z.closed AND z.deadline>now() AND public.hiring_available(z,who) FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
   IF op='save' THEN
    IF d->>'saved'='true' THEN INSERT INTO public.hiring_saved VALUES(j.id,who) ON CONFLICT DO NOTHING;
    ELSE DELETE FROM public.hiring_saved WHERE job=j.id AND student=who;END IF;
   ELSE
    SELECT info INTO profile_data FROM public.hiring_profiles WHERE scope=sc AND student=who;
    IF NOT FOUND OR d->'consent' IS DISTINCT FROM 'true'::jsonb OR NOT public.hiring_limit(sc,'apply:'||who,30) THEN RAISE EXCEPTION 'Profile or consent required' USING ERRCODE='22023'; END IF;
    INSERT INTO public.hiring_candidates(id,job,student,details,resume) VALUES(target,j.id,who,profile_data||jsonb_build_object('name',person,'email',contact,'letter',d->>'letter'),d->>'resume');
    SELECT coalesce((SELECT email FROM public.hiring_employers WHERE id=j.company),(SELECT email FROM public.institution_staff WHERE application_id=j.school AND is_primary AND revoked_at IS NULL LIMIT 1)) INTO contact;
    INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref,destination) VALUES(sc,CASE WHEN j.school IS NULL THEN 'company_application' ELSE 'school_application' END,target,who::text,contact);
   END IF;
   RETURN '{"saved":true}';
  ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
 IF mode_key IN ('school','employer') THEN
  IF op='network' AND aid IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT he.id,he.profile->>'name' AS name,he.profile->>'website' AS website,hp.accepted FROM public.hiring_employers he
     LEFT JOIN public.hiring_partners hp ON hp.company=he.id AND hp.school=aid
     WHERE he.scope=sc AND he.state='approved' ORDER BY he.profile->>'name',he.id LIMIT 11 OFFSET page_no*10) t;
  ELSIF op='network' AND firm IS NOT NULL THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT hp.school AS id,ip.display_name AS name,hp.accepted FROM public.hiring_partners hp
     JOIN public.institution_profiles ip ON ip.application_id=hp.school JOIN public.institution_connections ic ON ic.application_id=hp.school
     WHERE hp.company=firm AND ic.scope=sc AND public.institution_matches(hp.school,ic.campus_id) ORDER BY ip.display_name,hp.school LIMIT 11 OFFSET page_no*10) t;
  ELSIF op='partner' THEN
   IF choice='invite' AND aid IS NOT NULL THEN
    PERFORM FROM public.hiring_employers WHERE scope=sc AND state='approved' AND id=target FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='P0404';END IF;
    INSERT INTO public.hiring_partners(school,company) VALUES(aid,target);
   ELSIF choice='accept' AND firm IS NOT NULL THEN
    UPDATE public.hiring_partners hp SET accepted=true FROM public.institution_connections ic
     WHERE hp.school=target AND hp.company=firm AND NOT hp.accepted AND ic.application_id=hp.school AND ic.scope=sc AND public.institution_matches(hp.school,ic.campus_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='P0404';END IF;
   ELSIF choice='remove' THEN
    DELETE FROM public.hiring_partners WHERE (company=firm AND school=target) OR (school=aid AND company=target);
    IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='P0404';END IF;
   ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'partner_'||choice,target,viewer);
   RETURN '{"saved":true}';
  ELSIF op='editJob' THEN
   SELECT * INTO j FROM public.hiring_jobs z WHERE z.id=target AND z.scope=sc AND (z.company=firm OR z.school=aid)
    AND NOT z.closed AND z.deadline>now() AND z.web_revision=(d->>'revision')::integer FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409';END IF;
   stamp:=(d->>'deadline')::timestamptz;
   IF stamp IS NULL OR stamp<=now() OR stamp>now()+interval '180 days' OR
      coalesce(length(btrim(d#>>'{info,title}')),0) NOT BETWEEN 3 AND 110 OR
      coalesce(length(btrim(d#>>'{info,description}')),0) NOT BETWEEN 30 AND 3500 OR
      coalesce(length(btrim(d#>>'{info,location}')),0) NOT BETWEEN 1 AND 100 OR
      coalesce(length(btrim(d#>>'{info,pay}')),0) NOT BETWEEN 1 AND 120 OR
      coalesce(d#>>'{info,arrangement}','') NOT IN ('Hybrid','On-site','Remote') OR
      (coalesce(d#>>'{info,type}','') NOT IN ('Full-time','Part-time','Internship','Co-op','Contract') AND
       (aid IS NULL OR coalesce(d#>>'{info,type}','')<>'Campus event')) THEN RAISE EXCEPTION 'Invalid edit' USING ERRCODE='22023';END IF;
   UPDATE public.hiring_jobs SET info=d->'info',deadline=stamp,web_revision=web_revision+1 WHERE id=j.id;
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'edited',j.id,viewer);
   RETURN '{"saved":true}';
  ELSIF op='publish' THEN
   stamp:=(d->>'deadline')::timestamptz;
   IF stamp<=now() OR stamp>now()+interval '180 days' OR NOT public.hiring_limit(sc,'post:'||viewer,20) THEN RAISE EXCEPTION 'Deadline' USING ERRCODE='22023';END IF;
   INSERT INTO public.hiring_jobs(id,scope,company,school,campus,org,info,deadline,created) VALUES(target,sc,firm,aid,cid,organisation,d->'info',stamp,clock_timestamp());
   INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'published',target,viewer);
   RETURN '{"saved":true}';
  ELSIF op='jobs' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
    SELECT z.id,z.info,z.deadline,z.web_visible AS shared,z.web_revision AS revision,z.closed OR z.deadline<=now() AS closed,count(x.id) AS total,
      count(*) FILTER(WHERE x.stage='shortlisted') AS shortlisted,count(*) FILTER(WHERE x.stage='interview') AS interviews,count(*) FILTER(WHERE x.stage='hired') AS hired
    FROM public.hiring_jobs z LEFT JOIN public.hiring_candidates x ON x.job=z.id AND x.stage<>'withdrawn'
    WHERE z.scope=sc AND (z.company=firm OR z.school=aid) GROUP BY z.id ORDER BY z.created DESC,z.id LIMIT 11 OFFSET page_no*10) t;
  ELSE
   SELECT * INTO j FROM public.hiring_jobs z WHERE z.id=(d->>'job')::uuid AND z.scope=sc AND (z.company=firm OR z.school=aid) FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Denied' USING ERRCODE='P0404'; END IF;
   IF op='close' THEN
    UPDATE public.hiring_jobs SET closed=true,web_visible=false,web_revision=web_revision+1 WHERE id=j.id AND NOT closed;
    IF FOUND THEN INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'closed',j.id,viewer); END IF;
    RETURN '{"saved":true}';
   ELSIF op='candidates' THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') INTO rows_out FROM (
     SELECT x.id,x.details,x.resume IS NOT NULL AS attached,x.revision,x.stage,x.note,x.changed
      FROM public.hiring_candidates x JOIN public.users u ON u.id=x.student WHERE x.job=j.id AND x.stage<>'withdrawn' AND x.details IS NOT NULL
       AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND public.hiring_available(j,x.student)
      ORDER BY x.changed DESC,x.id LIMIT 11 OFFSET page_no*10) t;
   ELSIF op IN ('resume','decision') THEN
    SELECT x.* INTO a FROM public.hiring_candidates x JOIN public.users u ON u.id=x.student
     WHERE x.job=j.id AND x.id=target AND x.revision=(d->>'revision')::int AND x.stage<>'withdrawn' AND x.details IS NOT NULL
      AND u.account_status='active' AND u.email_verified_at IS NOT NULL AND public.hiring_available(j,x.student) FOR UPDATE OF x;
    IF NOT FOUND THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
    IF op='resume' THEN
     INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref) VALUES(sc,'resume_read',target,viewer);
     RETURN jsonb_build_object('resume',a.resume);
    END IF;
    IF a.stage IN ('hired','declined') OR choice NOT IN ('shortlisted','interview','hired','declined') OR choice=a.stage AND choice<>'interview' THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
    IF choice='interview' THEN
     SELECT l.invitation_id INTO token_id FROM public.meeting_invitation_links l JOIN public.meeting_meetings m USING(meeting_id)
      WHERE l.token_digest=d->>'digest' AND l.scope=sc AND l.kind='share' AND l.revoked_at IS NULL AND l.expires_at>now()
       AND m.meeting_mode='one_on_one' AND m.meeting_type='scheduled' AND m.status='scheduled' AND m.starts_at>now()
       AND m.host_id<>a.student AND NOT public.meeting_users_are_blocked(m.host_id,a.student);
     IF NOT FOUND OR token_id=a.interview THEN RAISE EXCEPTION 'Interview link' USING ERRCODE='22023';END IF;
    END IF;
    UPDATE public.hiring_candidates SET stage=choice,revision=revision+1,changed=now(),note=d->>'note',interview=token_id,secret=d->>'secret',
     resume=CASE WHEN choice IN ('declined','hired') THEN NULL ELSE resume END WHERE id=target;
    INSERT INTO public.hiring_events(scope,kind,subject_id,actor_ref,destination)
     SELECT sc,choice,target,viewer,email FROM public.users WHERE id=a.student AND email=a.details->>'email';
    RETURN '{"saved":true}';
   ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501';END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('items',rows_out-10,'more',jsonb_array_length(rows_out)>10);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Duplicate' USING ERRCODE='P0409';
END;
$$;
REVOKE ALL ON FUNCTION public.hiring_limit(text,text,int),public.hiring_available(public.hiring_jobs,bigint),public.hiring_api(text,text,bigint,int,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.hiring_api(text,text,bigint,int,text,text,jsonb) TO tulinkup_backend;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE public.peer_hiring_policy(
 school uuid PRIMARY KEY REFERENCES public.institution_connections(application_id) ON DELETE CASCADE,
 paused boolean NOT NULL DEFAULT false,minimum integer NOT NULL DEFAULT 0 CHECK(minimum BETWEEN 0 AND 100),
 transcript boolean NOT NULL DEFAULT false,revision integer NOT NULL DEFAULT 1
);
CREATE TABLE public.peer_course_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),school uuid NOT NULL REFERENCES public.institution_connections(application_id) ON DELETE CASCADE,
 campus bigint NOT NULL,student bigint NOT NULL,program_name text CHECK(length(program_name) BETWEEN 2 AND 200),code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9 ._-]{0,29}$'),
 course text NOT NULL CHECK(length(course) BETWEEN 2 AND 100),year_no integer NOT NULL CHECK(year_no BETWEEN 1 AND 12),
 grade numeric NOT NULL CHECK(grade BETWEEN 0 AND 100),minimum integer NOT NULL,
 private_id text,experience text NOT NULL CHECK(length(experience)<=1000),motivation text NOT NULL CHECK(length(motivation) BETWEEN 10 AND 1200),
 availability text NOT NULL CHECK(length(availability) BETWEEN 3 AND 500),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','review','documents','shortlisted','waitlisted','approved','declined','withdrawn','revoked')),
 note text CHECK(length(note)<=500),interview uuid UNIQUE REFERENCES public.meeting_invitation_links(invitation_id) ON DELETE SET NULL,invite_secret text,
 intake uuid REFERENCES public.sponsored_intakes(id),compensation text CHECK(length(compensation) BETWEEN 2 AND 200),
 weekly_hours integer CHECK(weekly_hours BETWEEN 1 AND 40),listed boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(student,campus) REFERENCES public.campus_memberships(user_id,institution_id) ON DELETE CASCADE,
 CHECK(NOT listed OR state='approved'),CHECK(state<>'approved' OR (intake IS NOT NULL AND compensation IS NOT NULL AND weekly_hours IS NOT NULL))
);
CREATE UNIQUE INDEX peer_course_unique ON public.peer_course_requests(school,student,regexp_replace(code,'[ ._-]','','g')) WHERE state NOT IN ('withdrawn','declined','revoked');
CREATE INDEX peer_course_review ON public.peer_course_requests(school,created_at DESC);
CREATE TABLE public.peer_course_files(
 request_id uuid PRIMARY KEY REFERENCES public.peer_course_requests(id) ON DELETE CASCADE,
 ciphertext text NOT NULL CHECK(length(ciphertext) BETWEEN 40 AND 750000)
);
CREATE TABLE public.peer_course_slots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),request_id uuid NOT NULL REFERENCES public.peer_course_requests(id) ON DELETE CASCADE,
 starts_at timestamptz NOT NULL,meeting_id uuid UNIQUE REFERENCES public.meeting_meetings(meeting_id),
 UNIQUE(request_id,starts_at)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['peer_course_requests','peer_hiring_policy','peer_course_files','peer_course_slots'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend',t);
 END LOOP;
END;
$$;

CREATE FUNCTION public.peer_course_retire() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='campus_memberships' THEN
  DELETE FROM public.peer_course_requests WHERE student=OLD.user_id AND campus=OLD.institution_id;
 ELSE
  UPDATE public.peer_course_requests SET state='revoked',listed=false,revision=revision+1 WHERE intake=NEW.id AND state='approved';
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER peer_end_membership AFTER UPDATE OF status,affiliation_type ON public.campus_memberships
 FOR EACH ROW WHEN(NEW.status<>'active' OR NEW.affiliation_type<>'student') EXECUTE FUNCTION public.peer_course_retire();
CREATE TRIGGER peer_end_intake AFTER UPDATE OF revoked_at ON public.sponsored_intakes
 FOR EACH ROW WHEN(NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION public.peer_course_retire();

CREATE FUNCTION public.peer_current(cid bigint,person bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.campus_memberships m JOIN public.users u ON u.id=m.user_id
 JOIN public.campus_institution_domains d ON d.institution_id=m.institution_id AND d.domain=m.verified_email_domain AND d.enabled
 WHERE m.institution_id=cid AND m.user_id=person AND m.status='active' AND m.affiliation_type='student' AND u.role='student' AND u.account_status='active' AND u.email_verified_at IS NOT NULL)
$$;

CREATE FUNCTION public.peer_hiring(origin text,actor bigint,proof text,op text,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE staff_mode boolean:=actor IS NULL; aid uuid; cid bigint; sid uuid; prog uuid; rec public.peer_course_requests%ROWTYPE;
 policy public.peer_hiring_policy%ROWTYPE; obj uuid:=(data->>'id')::uuid; ret jsonb; rows_json jsonb; stamp timestamptz;
 stage text:=data->>'decision'; pos integer:=coalesce((data->>'offset')::integer,0); token_id uuid; new_id uuid;
BEGIN
 IF staff_mode THEN
  IF proof IS NULL OR public.institution_portal(origin,'overview',proof,'{}')->>'primary' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT s.application_id,c.campus_id,s.id INTO aid,cid,sid FROM public.institution_sessions k JOIN public.institution_staff s ON s.id=k.staff_id
    JOIN public.institution_connections c ON c.application_id=s.application_id WHERE k.digest=proof AND c.scope=origin AND s.is_primary FOR SHARE OF c;
 ELSE
  cid:=(data->>'campus')::bigint;
  IF proof IS NOT NULL OR NOT public.peer_current(cid,actor) THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  SELECT c.application_id INTO aid FROM public.institution_connections c JOIN public.institution_profiles p USING(application_id)
    WHERE c.scope=origin AND p.scope=origin AND c.campus_id=cid FOR SHARE OF p,c;
 END IF;
 IF aid IS NULL OR NOT public.institution_matches(aid,cid) THEN RAISE EXCEPTION 'No active partner' USING ERRCODE='P0404'; END IF;
 IF op='peerPolicy' THEN PERFORM FROM public.institution_connections WHERE application_id=aid FOR UPDATE;END IF;
 SELECT * INTO policy FROM public.peer_hiring_policy WHERE school=aid;
 IF NOT FOUND THEN policy.minimum:=0;policy.paused:=false;policy.transcript:=false;policy.revision:=0;END IF;
 SELECT id INTO prog FROM public.sponsored_intakes WHERE school=aid AND campus=cid AND revoked_at IS NULL FOR SHARE;
 IF NOT staff_mode AND op='peerBook' THEN
  SELECT r.* INTO rec FROM public.peer_course_requests r JOIN public.peer_course_slots sl ON sl.request_id=r.id
   WHERE sl.id=(data->>'slot')::uuid AND r.school=aid AND r.campus=cid AND r.state='approved' AND r.listed AND r.intake=prog AND r.student<>actor FOR UPDATE OF r;
  IF NOT FOUND OR NOT public.peer_current(cid,rec.student) OR public.meeting_users_are_blocked(actor,rec.student) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
  SELECT starts_at INTO stamp FROM public.peer_course_slots WHERE id=(data->>'slot')::uuid AND meeting_id IS NULL FOR UPDATE;
  IF stamp IS NULL OR stamp<=clock_timestamp() THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0409'; END IF;
  PERFORM public.meeting_check_rate(actor,'create');
  PERFORM public.meeting_lock_schedules(ARRAY[rec.student,actor]);
  IF public.meeting_schedule_conflicts(actor,stamp,stamp+interval '30 minutes') OR public.meeting_schedule_conflicts(rec.student,stamp,stamp+interval '30 minutes')
    THEN RAISE EXCEPTION 'Conflict' USING ERRCODE='P0409';END IF;
  PERFORM set_config('tulinkup.meeting_notification_scope',origin,true);
  IF data->>'notify'='true' THEN
   PERFORM set_config('tulinkup.meeting_notifications_enabled','true',true);
   PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','true',true);
  END IF;
  INSERT INTO public.meeting_meetings(host_id,title,description,meeting_type,meeting_mode,starts_at,ends_at,max_participants)
   VALUES(rec.student,'Campus tutoring · '||rec.code,'Institution-sponsored tutoring','scheduled','one_on_one',stamp,stamp+interval '30 minutes',2) RETURNING meeting_id INTO new_id;
  INSERT INTO public.meeting_participants(meeting_id,user_id,participant_status,responded_at) VALUES(new_id,actor,'accepted',clock_timestamp());
  INSERT INTO public.meeting_audit_events(meeting_id,actor_id,event_type) VALUES(new_id,rec.student,'meeting_created'),(new_id,actor,'participant_accepted');
  UPDATE public.peer_course_slots SET meeting_id=new_id WHERE id=(data->>'slot')::uuid;
  RETURN jsonb_build_object('meeting',new_id);
 END IF;
 IF op='peerList' AND pos BETWEEN 0 AND 100000 THEN
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id),'[]') INTO rows_json FROM (
   SELECT r.id,r.course,r.code,r.state,r.note,r.listed,r.revision,r.created_at,r.compensation,r.weekly_hours,r.availability,
    u.full_name,coalesce(r.program_name,mprogram.name) AS program,r.year_no,r.grade,r.minimum,r.experience,r.motivation,
    EXISTS(SELECT FROM public.peer_course_files f WHERE f.request_id=r.id) AS attached,
    CASE WHEN link.revoked_at IS NULL AND link.expires_at>clock_timestamp() AND mt.status IN ('scheduled','live') AND NOT public.meeting_users_are_blocked(mt.host_id,r.student) THEN mt.starts_at END AS interview_at,
    CASE WHEN NOT staff_mode AND link.revoked_at IS NULL AND link.expires_at>clock_timestamp() AND mt.status IN ('scheduled','live') AND NOT public.meeting_users_are_blocked(mt.host_id,r.student) THEN r.invite_secret END AS encrypted_invite,
    CASE WHEN NOT staff_mode AND r.state='approved' THEN
     (SELECT coalesce(jsonb_agg(jsonb_build_object('id',sl.id,'time',sl.starts_at,'meeting',sl.meeting_id,'status',mm.status) ORDER BY sl.starts_at),'[]')
      FROM public.peer_course_slots sl LEFT JOIN public.meeting_meetings mm ON mm.meeting_id=sl.meeting_id WHERE sl.request_id=r.id AND sl.starts_at+interval '30 minutes'>clock_timestamp()) END AS slots
    FROM public.peer_course_requests r JOIN public.users u ON u.id=r.student
    JOIN public.campus_memberships m ON m.institution_id=r.campus AND m.user_id=r.student
    LEFT JOIN public.campus_programs mprogram ON mprogram.id=m.program_id AND mprogram.institution_id=r.campus
    LEFT JOIN public.meeting_invitation_links link ON link.invitation_id=r.interview AND link.scope=origin
    LEFT JOIN public.meeting_meetings mt ON mt.meeting_id=link.meeting_id
    WHERE r.school=aid AND r.campus=cid AND ((staff_mode AND r.state<>'withdrawn' AND public.peer_current(cid,r.student)) OR r.student=actor)
     AND (NOT staff_mode OR strpos(lower(r.code||' '||r.course),lower(coalesce(data->>'search','')))>0)
    ORDER BY r.created_at DESC,r.id LIMIT 11 OFFSET pos) q;
  SELECT jsonb_build_object('items',rows_json-10,'more',jsonb_array_length(rows_json)>10,'paused',policy.paused,'minimum',policy.minimum,
   'transcript',policy.transcript,'revision',policy.revision,'funded',prog IS NOT NULL,
   'name',u.full_name,'program',p.name) INTO ret FROM (SELECT 1) seed LEFT JOIN public.users u ON u.id=actor
   LEFT JOIN public.campus_memberships m ON m.user_id=u.id AND m.institution_id=cid LEFT JOIN public.campus_programs p ON p.id=m.program_id;
  RETURN ret;
 END IF;
 IF staff_mode AND op='peerPolicy' THEN
  IF (data->>'revision')::int IS DISTINCT FROM policy.revision THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409';END IF;
  INSERT INTO public.peer_hiring_policy(school,paused,minimum,transcript) VALUES(aid,(data->>'paused')::boolean,(data->>'minimum')::int,(data->>'transcript')::boolean)
   ON CONFLICT(school) DO UPDATE SET paused=excluded.paused,minimum=excluded.minimum,transcript=excluded.transcript,revision=peer_hiring_policy.revision+1;
 ELSIF NOT staff_mode AND op='peerApply' THEN
  PERFORM FROM public.campus_memberships WHERE user_id=actor AND institution_id=cid AND status='active' AND affiliation_type='student' FOR UPDATE;
  IF NOT FOUND OR policy.paused OR (data->>'revision')::int IS DISTINCT FROM policy.revision OR (data->>'grade')::numeric<policy.minimum OR
    (policy.transcript AND data->>'file' IS NULL) OR data->'consent' IS DISTINCT FROM 'true'::jsonb OR data->>'privateId' IS NULL
    OR (SELECT count(*) FROM public.peer_course_requests WHERE student=actor AND school=aid AND (state NOT IN ('withdrawn','declined','revoked') OR created_at>now()-interval '24 hours'))>=10
   THEN RAISE EXCEPTION 'Application unavailable' USING ERRCODE='P0409';END IF;
  INSERT INTO public.peer_course_requests(id,school,campus,student,program_name,code,course,year_no,grade,minimum,private_id,experience,motivation,availability)
   VALUES(obj,aid,cid,actor,coalesce((SELECT p.name FROM public.campus_memberships m JOIN public.campus_programs p ON p.id=m.program_id AND p.institution_id=cid WHERE m.user_id=actor AND m.institution_id=cid),data->>'program'),data->>'code',data->>'course',(data->>'year')::int,(data->>'grade')::numeric,policy.minimum,data->>'privateId',data->>'experience',data->>'motivation',data->>'availability');
  IF data->>'file' IS NOT NULL THEN INSERT INTO public.peer_course_files VALUES(obj,data->>'file'); END IF;
 ELSE
  SELECT * INTO rec FROM public.peer_course_requests WHERE id=obj AND school=aid AND campus=cid AND (student=actor OR staff_mode) FOR UPDATE;
  IF NOT FOUND OR NOT public.peer_current(cid,rec.student) THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404';END IF;
  IF (data->>'revision')::int IS DISTINCT FROM rec.revision THEN RAISE EXCEPTION 'Changed' USING ERRCODE='P0409'; END IF;
  IF staff_mode AND op='peerRead' AND rec.state IN ('pending','review','documents','shortlisted','waitlisted') THEN
   ret:=jsonb_build_object('privateId',rec.private_id,'file',(SELECT ciphertext FROM public.peer_course_files WHERE request_id=obj));
  ELSIF staff_mode AND op='peerDecision' AND rec.state NOT IN ('withdrawn','revoked','declined') THEN
   IF (rec.state='approved' AND stage IS DISTINCT FROM 'revoked') OR (rec.state<>'approved' AND stage NOT IN ('review','documents','shortlisted','waitlisted','approved','declined'))
    OR (rec.state='documents' AND stage NOT IN ('documents','declined'))
    OR (stage='documents' AND coalesce(length(data->>'note'),0)<3)
    OR (stage='approved' AND (prog IS NULL OR rec.state='documents' OR data->>'compensation' IS NULL OR data->>'hours' IS NULL))
    THEN RAISE EXCEPTION 'Decision unavailable' USING ERRCODE='P0409'; END IF;
   UPDATE public.peer_course_requests SET state=stage,note=data->>'note',revision=revision+1,listed=false,
    intake=CASE WHEN stage='approved' THEN prog END,compensation=CASE WHEN stage='approved' THEN data->>'compensation' END,
    weekly_hours=CASE WHEN stage='approved' THEN (data->>'hours')::int END WHERE id=obj;
  ELSIF staff_mode AND op='peerInterview' AND rec.state IN ('pending','review','waitlisted','shortlisted') THEN
   SELECT l.invitation_id INTO token_id FROM public.meeting_invitation_links l JOIN public.meeting_meetings m USING(meeting_id)
   WHERE l.scope=origin AND l.token_digest=data->>'digest' AND l.kind='share' AND l.revoked_at IS NULL AND l.expires_at>clock_timestamp()
    AND m.meeting_mode='one_on_one' AND m.meeting_type='scheduled' AND m.status='scheduled' AND m.starts_at>clock_timestamp() AND m.host_id<>rec.student
    AND NOT public.meeting_users_are_blocked(m.host_id,rec.student);
   IF NOT FOUND THEN RAISE EXCEPTION 'Use an active interview link' USING ERRCODE='22023';END IF;
   UPDATE public.peer_course_requests SET interview=token_id,invite_secret=data->>'secret',revision=revision+1 WHERE id=obj;
  ELSIF NOT staff_mode AND op='peerFile' AND rec.state='documents' AND data->>'file' IS NOT NULL THEN
   INSERT INTO public.peer_course_files VALUES(obj,data->>'file') ON CONFLICT(request_id) DO UPDATE SET ciphertext=excluded.ciphertext;
   UPDATE public.peer_course_requests SET state='review',revision=revision+1 WHERE id=obj;
  ELSIF NOT staff_mode AND op='peerWithdraw' AND rec.state NOT IN ('withdrawn','revoked','declined') THEN
   UPDATE public.peer_course_requests SET state='withdrawn',listed=false,revision=revision+1 WHERE id=obj;
  ELSIF NOT staff_mode AND op='peerPublish' AND rec.state='approved' THEN
   UPDATE public.peer_course_requests SET listed=(data->>'visible')::boolean,revision=revision+1 WHERE id=obj;
  ELSIF NOT staff_mode AND op='peerSlot' AND rec.state='approved' THEN
   stamp:=(data->>'time')::timestamptz;
   PERFORM public.meeting_lock_schedules(ARRAY[actor]);
   IF stamp IS NULL OR stamp<clock_timestamp()+interval '15 minutes' OR stamp>clock_timestamp()+interval '90 days' OR mod(extract(epoch FROM stamp),900)<>0
    OR public.meeting_schedule_conflicts(actor,stamp,stamp+interval '30 minutes')
    OR EXISTS(SELECT FROM public.peer_course_slots sl JOIN public.peer_course_requests r ON r.id=sl.request_id WHERE r.student=actor AND r.state='approved' AND sl.starts_at<stamp+interval '30 minutes' AND sl.starts_at+interval '30 minutes'>stamp)
    OR (SELECT count(*) FROM public.peer_course_slots WHERE request_id=obj AND starts_at>=now())>=30
    OR (SELECT count(*) FROM public.peer_course_slots sl JOIN public.peer_course_requests r ON r.id=sl.request_id WHERE r.id=obj AND date_trunc('week',sl.starts_at AT TIME ZONE 'UTC')=date_trunc('week',stamp AT TIME ZONE 'UTC'))>=rec.weekly_hours*2
    THEN RAISE EXCEPTION 'Slot unavailable' USING ERRCODE='P0409'; END IF;
   INSERT INTO public.peer_course_slots(request_id,starts_at) VALUES(obj,stamp);
  ELSIF NOT staff_mode AND op='peerRemoveSlot' AND rec.state='approved' THEN
   DELETE FROM public.peer_course_slots WHERE request_id=obj AND id=(data->>'slot')::uuid AND meeting_id IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Slot unavailable' USING ERRCODE='P0409'; END IF;
  ELSE RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF op IN ('peerDecision','peerWithdraw') AND (SELECT state FROM public.peer_course_requests WHERE id=obj) IN ('approved','withdrawn','declined','revoked') THEN
   DELETE FROM public.peer_course_files WHERE request_id=obj;
   UPDATE public.peer_course_requests SET private_id=NULL,invite_secret=NULL,interview=NULL WHERE id=obj;
  END IF;
 END IF;
 IF staff_mode THEN INSERT INTO public.institution_onboarding_events(application_id,staff_id,operation,reason) VALUES(aid,sid,op,obj::text);END IF;
 RETURN coalesce(ret,'{"saved":true}'::jsonb);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Duplicate' USING ERRCODE='P0409';
END;
$$;

REVOKE ALL ON FUNCTION public.peer_hiring(text,bigint,text,text,jsonb),public.peer_course_retire(),public.peer_current(bigint,bigint)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.peer_hiring(text,bigint,text,text,jsonb) TO tulinkup_backend;
CREATE OR REPLACE FUNCTION public.sponsored_student_listing(origin text,actor bigint,op text,data jsonb)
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
   SELECT * FROM (SELECT l.listing_id AS id,u.full_name AS name,l.subject,l.school_url AS url,a.student=actor AS mine,NULL::jsonb AS slots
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
   UNION ALL
   SELECT r.id,u.full_name,r.code||' · '||r.course,NULL::text,r.student=actor,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('id',sl.id,'time',sl.starts_at) ORDER BY sl.starts_at),'[]')
      FROM public.peer_course_slots sl WHERE sl.request_id=r.id AND sl.meeting_id IS NULL AND sl.starts_at>clock_timestamp()
      AND NOT public.meeting_schedule_conflicts(r.student,sl.starts_at,sl.starts_at+interval '30 minutes')
      AND NOT public.meeting_schedule_conflicts(actor,sl.starts_at,sl.starts_at+interval '30 minutes'))
   FROM public.peer_course_requests r JOIN public.users u ON u.id=r.student
    JOIN public.sponsored_intakes i ON i.id=r.intake AND i.school=r.school AND i.campus=cid AND i.revoked_at IS NULL
    JOIN public.institution_connections c ON c.application_id=r.school AND c.campus_id=cid AND c.scope=origin
    JOIN public.institution_profiles p ON p.application_id=r.school AND p.scope=origin
   WHERE r.campus=cid AND r.state='approved' AND r.listed AND public.peer_current(cid,r.student)
    AND public.institution_matches(r.school,cid) AND NOT public.meeting_users_are_blocked(actor,r.student)
    AND strpos(lower(u.full_name||' '||r.course||' '||r.code),term)>0
   ) combined ORDER BY lower(combined.name),combined.id LIMIT 21 OFFSET pos) t;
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
COMMIT;

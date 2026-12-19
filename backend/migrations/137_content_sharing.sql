BEGIN;
SET LOCAL lock_timeout='5s';

-- References only: eligibility and content are resolved anew, never copied into a repost.
CREATE TABLE public.content_reposts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL,
 actor_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('post','tutor','group','course','job','certificate')),
 target_id text NOT NULL CHECK(length(target_id) BETWEEN 1 AND 36),
 thoughts text NOT NULL DEFAULT '' CHECK(length(thoughts)<=1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 hidden boolean NOT NULL DEFAULT false,
 UNIQUE(scope,actor_id,kind,target_id)
);
CREATE INDEX content_reposts_feed ON public.content_reposts(scope,created_at DESC,id DESC) WHERE NOT hidden;
CREATE INDEX content_reposts_target ON public.content_reposts(scope,kind,target_id) WHERE NOT hidden;
CREATE TABLE public.content_repost_reports (
 repost_id uuid REFERENCES public.content_reposts(id) ON DELETE CASCADE,
 reporter_id bigint REFERENCES public.users(id) ON DELETE CASCADE,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 PRIMARY KEY(repost_id,reporter_id)
);
CREATE TABLE public.content_share_intents (
 scope text NOT NULL, kind text NOT NULL, target_id text NOT NULL,
 channel text NOT NULL CHECK(channel IN ('copy','native','whatsapp','facebook','linkedin','x','telegram','email','message')),
 day date NOT NULL DEFAULT CURRENT_DATE, total bigint NOT NULL DEFAULT 1 CHECK(total>0),
 PRIMARY KEY(scope,kind,target_id,channel,day)
);
CREATE TABLE public.content_repost_moderation (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, repost_id uuid NOT NULL,
 actor_id bigint NOT NULL REFERENCES public.users(id), action text NOT NULL CHECK(action IN ('hide','restore','dismiss')),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 500), created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.content_repost_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_reposts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_repost_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_share_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_reposts,public.content_repost_reports,public.content_share_intents,public.content_repost_moderation FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.content_share_target(p_scope text,p_actor bigint,p_kind text,p_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb; owner_id bigint; owner_only boolean:=false; eligible boolean;
BEGIN
 IF p_scope IS NULL OR p_id IS NULL OR p_kind IS NULL THEN RETURN NULL; END IF;
 IF p_kind IN ('post','tutor','group') THEN
  IF p_id !~ '^[1-9][0-9]{0,18}$' THEN RETURN NULL; END IF;
  IF p_id::numeric>9223372036854775807 THEN RETURN NULL; END IF;
 ELSIF p_kind IN ('course','preview','job','company','certificate') THEN
  IF p_id !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' THEN RETURN NULL; END IF;
 ELSE RETURN NULL; END IF;
 eligible:=coalesce(public.community_is_eligible_member(p_actor),false);
 IF p_kind='post' AND eligible THEN
  SELECT p.author_id,EXISTS(SELECT FROM public.course_portfolio_projects x WHERE x.post_id=p.id),
   jsonb_build_object('title',coalesce(p.title,CASE WHEN p.post_type='video' THEN 'Educational video' ELSE 'Community post' END),
    'description',left(p.content,500),'author',coalesce(nullif(btrim(sp.display_name),''),u.full_name),
    'path','/shared/post/'||p.id,'postType',p.post_type,
    'content',p.content,'resourceUrl',p.resource_url,
    'video',CASE WHEN v.id IS NOT NULL THEN jsonb_build_object('videoId',v.id,'durationSeconds',v.duration_seconds,'width',v.width,'height',v.height) END)
  INTO owner_id,owner_only,result
  FROM public.community_posts p JOIN public.users u ON u.id=p.author_id
  LEFT JOIN public.student_profiles sp ON sp.user_id=u.id
  LEFT JOIN public.student_community_preferences cp ON cp.user_id=u.id
  LEFT JOIN public.community_post_videos v ON v.post_id=p.id AND v.status='ready' AND v.author_id=p.author_id
  WHERE p.id=p_id::bigint AND p.visibility='community' AND p.deleted_at IS NULL AND p.moderation_status='active'
   AND NOT coalesce(cp.private_account,u.role<>'tutor') AND coalesce(cp.discoverable,u.role='tutor')
   AND public.community_posts_can_view(p_actor,p.author_id,p.visibility)
   AND (p.post_type<>'video' OR v.id IS NOT NULL);
 ELSIF p_kind='tutor' THEN
  SELECT u.id,jsonb_build_object('title',u.full_name,'description',left(coalesce(tp.title,tp.subject,''),500),'author',u.full_name)
  INTO owner_id,result FROM public.users u JOIN public.tutor_profiles tp ON tp.user_id=u.id
   WHERE u.id=p_id::bigint AND u.role='tutor' AND u.account_status='active' AND tp.approval_status='approved';
 ELSIF p_kind='group' THEN
  SELECT u.id,jsonb_build_object('title',g.title,'description',left(g.description,500),'author',u.full_name,'path','/group-classes/'||g.id)
  INTO owner_id,result FROM public.group_classes g JOIN public.users u ON u.id=g.tutor_id
  WHERE g.id=p_id::bigint AND g.status='published' AND g.scheduled_at>now()
   AND u.role='tutor' AND u.account_status='active' AND EXISTS(SELECT FROM public.tutor_profiles t WHERE t.user_id=u.id AND t.approval_status='approved');
 ELSIF p_kind IN ('course','preview') AND eligible THEN
  SELECT c.tutor_id,jsonb_build_object('title',CASE WHEN p_kind='preview' THEN 'Free preview · '||c.title ELSE c.title END,
    'description',left(c.description,500),'author',u.full_name,'path','/courses/'||c.course_id||CASE WHEN p_kind='preview' THEN '?preview=1#course-preview' ELSE '' END)
  INTO owner_id,result FROM public.learning_courses c JOIN public.users u ON u.id=c.tutor_id
  WHERE c.course_id=p_id::uuid AND c.status='published' AND c.publication_scope=p_scope
   AND public.course_visible(p_actor,c.tutor_id)
   AND NOT EXISTS(SELECT FROM public.course_moderation cm WHERE cm.course_id=c.course_id AND cm.scope=p_scope AND cm.state='suspended')
   AND (p_kind='course' OR EXISTS(SELECT FROM public.course_marketplace_settings m
      JOIN public.course_lessons l ON l.lesson_id=m.preview_lesson_id JOIN public.course_modules n USING(module_id)
      WHERE m.course_id=c.course_id AND m.scope=p_scope AND n.course_id=c.course_id));
 ELSIF p_kind='job' THEN
  SELECT jsonb_build_object('title',j.info->>'title','description',left(j.info->>'description',500),'author',e.profile->>'name','path','/jobs/'||j.id)
  INTO result FROM public.hiring_jobs j JOIN public.hiring_employers e ON e.id=j.company AND e.scope=j.scope
  WHERE j.id=p_id::uuid AND j.scope=p_scope AND j.school IS NULL AND j.web_visible AND NOT j.closed AND NOT j.moderated AND j.deadline>now()
   AND e.state='approved' AND e.web_visible;
 ELSIF p_kind='company' THEN
  SELECT jsonb_build_object('title',e.profile->>'name','description',left(e.web_profile->>'about',500),'path','/jobs/companies/'||e.id)
  INTO result FROM public.hiring_employers e WHERE e.id=p_id::uuid AND e.scope=p_scope AND e.state='approved' AND e.web_visible;
 ELSIF p_kind='certificate' THEN
  owner_only:=true;
  SELECT c.learner_id,jsonb_build_object('title','Certificate · '||c.course_title,'author',c.learner_name,'path','/verify-course/'||c.certificate_id)
  INTO owner_id,result FROM public.course_certificates c JOIN public.users u ON u.id=c.learner_id
  WHERE c.certificate_id=p_id::uuid AND c.scope=p_scope AND c.shared AND u.account_status='active'
   AND u.email_verified_at IS NOT NULL AND u.role IN ('student','tutor');
 END IF;
 IF result IS NULL OR (owner_id IS NOT NULL AND EXISTS(SELECT FROM public.user_blocks
   WHERE (blocker_id=p_actor AND blocked_id=owner_id) OR (blocker_id=owner_id AND blocked_id=p_actor))) THEN RETURN NULL; END IF;
 RETURN result||jsonb_build_object('kind',p_kind,'id',p_id,'canShare',NOT owner_only OR coalesce(p_actor=owner_id,false),
  'canRepost',eligible AND p_kind NOT IN ('company','preview') AND (NOT owner_only OR coalesce(p_actor=owner_id,false)));
END $$;

CREATE FUNCTION public.content_sharing(p_scope text,p_actor bigint,p_action text,p_kind text,p_id text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target jsonb; entries jsonb; own uuid; n bigint; off int; rid uuid; channel_key text; note text;
BEGIN
 IF p_scope IS NULL OR length(p_scope)>200 OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE='22023'; END IF;
 IF p_action='target' THEN
  IF public.community_is_eligible_member(p_actor) THEN PERFORM public.community_posts_check_rate(p_actor,'read'); END IF;
  target:=public.content_share_target(p_scope,p_actor,p_kind,p_id);
  IF target IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  IF public.community_is_eligible_member(p_actor) THEN
   SELECT id INTO own FROM public.content_reposts WHERE scope=p_scope AND actor_id=p_actor AND kind=p_kind AND target_id=p_id AND NOT hidden;
   SELECT count(*) INTO n FROM public.content_reposts r WHERE r.scope=p_scope AND r.kind=p_kind AND r.target_id=p_id AND NOT r.hidden
    AND public.community_posts_can_view(p_actor,r.actor_id,'community')
    AND (public.content_share_target(p_scope,r.actor_id,r.kind,r.target_id)->>'canRepost')::boolean IS TRUE;
  END IF;
  RETURN jsonb_build_object('target',target,'own',own,'count',coalesce(n,0));
 END IF;
 PERFORM public.community_posts_check_rate(p_actor,CASE WHEN p_action='feed' THEN 'read' ELSE 'write' END);
 IF p_action='feed' THEN
  off:=(p_data->>'offset')::int;
  IF off IS NULL OR off NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY created_at DESC,id DESC),'[]'::jsonb) INTO entries FROM (
   SELECT r.id,r.created_at,jsonb_build_object('id',r.id,'actor',coalesce(nullif(btrim(sp.display_name),''),u.full_name),
    'thoughts',r.thoughts,'createdAt',r.created_at,'own',r.actor_id=p_actor,'target',t.value-'content'-'resourceUrl'-'video') item
   FROM public.content_reposts r JOIN public.users u ON u.id=r.actor_id LEFT JOIN public.student_profiles sp ON sp.user_id=u.id
   CROSS JOIN LATERAL (SELECT public.content_share_target(p_scope,p_actor,r.kind,r.target_id) AS value) t
   WHERE r.scope=p_scope AND NOT r.hidden AND public.community_posts_can_view(p_actor,r.actor_id,'community') AND t.value IS NOT NULL
    -- Revalidate the original reposter too (including ownership-only target rules).
    AND (public.content_share_target(p_scope,r.actor_id,r.kind,r.target_id)->>'canRepost')::boolean IS TRUE
   ORDER BY r.created_at DESC,r.id DESC LIMIT 21 OFFSET off) q;
  RETURN jsonb_build_object('items',entries-20,'more',jsonb_array_length(entries)>20);
 ELSIF p_action='undo' THEN
  DELETE FROM public.content_reposts WHERE scope=p_scope AND actor_id=p_actor AND kind=p_kind AND target_id=p_id AND NOT hidden;
  RETURN jsonb_build_object('saved',true);
 ELSIF p_action='report' THEN
  rid:=(p_data->>'repostId')::uuid; note:=btrim(p_data->>'reason');
  IF note IS NULL OR length(note) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid report' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT FROM public.content_reposts r WHERE r.id=rid AND r.scope=p_scope AND NOT r.hidden AND r.actor_id<>p_actor
    AND public.community_posts_can_view(p_actor,r.actor_id,'community') AND public.content_share_target(p_scope,p_actor,r.kind,r.target_id) IS NOT NULL)
   THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  INSERT INTO public.content_repost_reports(repost_id,reporter_id,reason) VALUES(rid,p_actor,note) ON CONFLICT(repost_id,reporter_id) DO UPDATE SET reason=excluded.reason,resolved_at=NULL,created_at=clock_timestamp() WHERE content_repost_reports.resolved_at IS NOT NULL;
  RETURN jsonb_build_object('saved',true);
 END IF;
 target:=public.content_share_target(p_scope,p_actor,p_kind,p_id);
 IF target IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 IF p_action='repost' AND (target->>'canRepost')::boolean THEN
  note:=coalesce(btrim(p_data->>'thoughts'),'');
  IF length(note)>1000 THEN RAISE EXCEPTION 'Invalid thoughts' USING ERRCODE='22023'; END IF;
  INSERT INTO public.content_reposts(scope,actor_id,kind,target_id,thoughts) VALUES(p_scope,p_actor,p_kind,p_id,note)
    ON CONFLICT(scope,actor_id,kind,target_id) DO NOTHING;
  SELECT id INTO own FROM public.content_reposts WHERE scope=p_scope AND actor_id=p_actor AND kind=p_kind AND target_id=p_id AND NOT hidden;
  IF own IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
  RETURN jsonb_build_object('own',own);
 ELSIF p_action='intent' AND (target->>'canShare')::boolean THEN
  channel_key:=p_data->>'channel';
  IF channel_key IS NULL OR channel_key NOT IN ('copy','native','whatsapp','facebook','linkedin','x','telegram','email','message') THEN RAISE EXCEPTION 'Invalid channel' USING ERRCODE='22023'; END IF;
  INSERT INTO public.content_share_intents(scope,kind,target_id,channel) VALUES(p_scope,p_kind,p_id,channel_key)
  ON CONFLICT(scope,kind,target_id,channel,day) DO UPDATE SET total=content_share_intents.total+1;
  RETURN jsonb_build_object('saved',true);
 END IF;
 RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.content_share_target(text,bigint,text,text),public.content_sharing(text,bigint,text,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.content_sharing(text,bigint,text,text,text,jsonb) TO tulinkup_backend;
CREATE FUNCTION public.content_repost_admin(p_scope text,p_actor bigint,p_version int,p_proof text,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE off int; rid uuid; note text; entries jsonb; hidden_filter boolean;
BEGIN
 IF public.administrator_governor(p_actor,p_version,p_proof) IS NOT TRUE THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
 IF p_action='analytics' THEN
  RETURN jsonb_build_object('reposts',(SELECT count(*) FROM public.content_reposts WHERE scope=p_scope AND NOT hidden),
   'channels',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.channel),'[]'::jsonb) FROM
    (SELECT channel,sum(total) AS total FROM public.content_share_intents WHERE scope=p_scope AND day>=CURRENT_DATE-29 GROUP BY channel) x),
   'byKind',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.kind),'[]'::jsonb) FROM
    (SELECT kind,count(*) AS total FROM public.content_reposts WHERE scope=p_scope AND NOT hidden GROUP BY kind) x));
 END IF;
 IF p_action='list' THEN
  off:=(p_data->>'offset')::int; hidden_filter:=(p_data->>'hidden')::boolean;
  IF off IS NULL OR off NOT BETWEEN 0 AND 100000 OR hidden_filter IS NULL THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY created_at DESC,id DESC),'[]'::jsonb) INTO entries FROM (
   SELECT r.id,r.created_at,jsonb_build_object('id',r.id,'kind',r.kind,'targetId',r.target_id,
    'actor',u.full_name,'thoughts',r.thoughts,'hidden',r.hidden,'createdAt',r.created_at,
    'reports',(SELECT coalesce(jsonb_agg(x.reason ORDER BY x.created_at DESC),'[]'::jsonb) FROM
        (SELECT reason,created_at FROM public.content_repost_reports WHERE repost_id=r.id AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 20) x)) item
   FROM public.content_reposts r JOIN public.users u ON u.id=r.actor_id WHERE r.scope=p_scope AND r.hidden=hidden_filter
    AND (hidden_filter OR EXISTS(SELECT FROM public.content_repost_reports z WHERE z.repost_id=r.id AND z.resolved_at IS NULL))
   ORDER BY r.created_at DESC,r.id DESC LIMIT 21 OFFSET off) q;
  RETURN jsonb_build_object('items',entries-20,'more',jsonb_array_length(entries)>20);
 END IF;
 IF p_action NOT IN ('hide','restore','dismiss') THEN RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
 rid:=(p_data->>'id')::uuid; note:=btrim(p_data->>'note');
 IF note IS NULL OR length(note) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid note' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.content_reposts WHERE id=rid AND scope=p_scope FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='P0404'; END IF;
 IF p_action<>'dismiss' THEN UPDATE public.content_reposts SET hidden=p_action='hide' WHERE id=rid; END IF;
 UPDATE public.content_repost_reports SET resolved_at=clock_timestamp() WHERE repost_id=rid AND resolved_at IS NULL;
 INSERT INTO public.content_repost_moderation(scope,repost_id,actor_id,action,note) VALUES(p_scope,rid,p_actor,p_action,note);
 RETURN jsonb_build_object('saved',true);
END $$;
REVOKE ALL ON FUNCTION public.content_repost_admin(text,bigint,int,text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.content_repost_admin(text,bigint,int,text,text,jsonb) TO tulinkup_backend;
COMMIT;

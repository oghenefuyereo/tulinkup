BEGIN;
SET LOCAL lock_timeout='5s';

-- A learner writes a separate description. Never copy assessments or storage keys.
CREATE TABLE public.course_portfolio_projects(
  submission_id uuid PRIMARY KEY REFERENCES public.course_submissions(submission_id) ON DELETE CASCADE,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 140 AND title ~ '[^[:space:]]'),
  summary text NOT NULL CHECK(char_length(summary) BETWEEN 1 AND 1500 AND summary ~ '[^[:space:]]'),
  project_url text CHECK(char_length(project_url)<=2048 AND project_url ~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]]*)?$'
      AND project_url !~ '[[:cntrl:]]' AND strpos(project_url,chr(92))=0),
  post_id bigint UNIQUE REFERENCES public.community_posts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX course_portfolio_candidates ON public.course_submissions(learner_id,scope,reviewed_at DESC,submission_id) WHERE state='graded';
ALTER TABLE public.course_portfolio_projects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_portfolio_projects FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_portfolio(p_actor bigint,p_scope text,p_action text,p_submission uuid,
 p_version uuid,p_title text,p_summary text,p_url text,p_audience text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  result jsonb; project public.course_portfolio_projects%ROWTYPE;
  course public.learning_courses%ROWTYPE; cid uuid; active_post bigint; resource text;
BEGIN
  PERFORM public.course_require_reader(p_actor,p_scope);
  IF p_action IN ('saved','available') THEN
    IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN
      RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023';
    END IF;
    SELECT coalesce(jsonb_agg(item ORDER BY reviewed_at DESC,submission_id),'[]'::jsonb) INTO result FROM (
      SELECT s.reviewed_at,s.submission_id,jsonb_build_object(
        'submissionId',s.submission_id,'courseId',s.course_id,'courseTitle',c.title,'kind',a.kind,
        'title',coalesce(x.title,a.title),'summary',x.summary,'url',x.project_url,'version',x.version,
        'audience',p.visibility,'published',c.status='published' AND c.publication_scope=p_scope
          AND public.course_visible(p_actor,c.tutor_id)) AS item
      FROM public.course_submissions s JOIN public.course_activities a ON a.activity_id=s.activity_id
      JOIN public.learning_courses c ON c.course_id=s.course_id
      LEFT JOIN public.course_portfolio_projects x ON x.submission_id=s.submission_id
      LEFT JOIN public.community_posts p ON p.id=x.post_id AND p.author_id=p_actor AND p.deleted_at IS NULL
      WHERE s.learner_id=p_actor AND s.scope=p_scope AND s.state='graded'
        AND a.kind IN ('project','final_project')
        AND ((p_action='saved' AND x.submission_id IS NOT NULL) OR
          (p_action='available' AND x.submission_id IS NULL AND c.status='published'
           AND c.publication_scope=p_scope AND public.course_visible(p_actor,c.tutor_id)))
      ORDER BY s.reviewed_at DESC,s.submission_id LIMIT 11 OFFSET p_offset
    ) page;
    RETURN jsonb_build_object('items',result-10,'hasMore',jsonb_array_length(result)>10);
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('save','share','withdraw','remove') THEN
    RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023';
  END IF;
  SELECT s.course_id INTO cid FROM public.course_submissions s JOIN public.course_activities a ON a.activity_id=s.activity_id
    WHERE s.submission_id=p_submission AND s.learner_id=p_actor AND s.scope=p_scope
      AND s.state='graded' AND a.kind IN ('project','final_project') FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable' USING ERRCODE='P0404'; END IF;
  SELECT * INTO project FROM public.course_portfolio_projects WHERE submission_id=p_submission FOR UPDATE;
  IF project.version IS DISTINCT FROM p_version OR (project.version IS NULL AND p_action<>'save')
    THEN RAISE EXCEPTION 'Refresh portfolio' USING ERRCODE='P0409'; END IF;
  SELECT id INTO active_post FROM public.community_posts WHERE id=project.post_id AND author_id=p_actor AND deleted_at IS NULL FOR UPDATE;
  IF p_action IN ('withdraw','remove') THEN
    -- Withdrawal remains possible after unpublication or loss of tutor approval.
    IF active_post IS NOT NULL THEN
      UPDATE public.community_posts SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
        WHERE id=active_post AND author_id=p_actor AND deleted_at IS NULL;
    END IF;
    IF p_action='remove' THEN
      DELETE FROM public.course_portfolio_projects WHERE submission_id=p_submission;
      RETURN jsonb_build_object('removed',true);
    END IF;
    UPDATE public.course_portfolio_projects SET post_id=NULL,version=gen_random_uuid()
       WHERE submission_id=p_submission RETURNING * INTO project;
  ELSE
    IF active_post IS NOT NULL THEN RAISE EXCEPTION 'Withdraw first' USING ERRCODE='P0409'; END IF;
    IF p_action='share' OR project.version IS NULL THEN
      course:=public.course_readable(p_actor,cid,p_scope,true);
    END IF;
    IF p_action='save' THEN
      INSERT INTO public.course_portfolio_projects(submission_id,title,summary,project_url)
        VALUES(p_submission,btrim(p_title),btrim(p_summary),p_url)
      ON CONFLICT(submission_id) DO UPDATE SET title=excluded.title,summary=excluded.summary,
        project_url=excluded.project_url,version=gen_random_uuid(),post_id=NULL RETURNING * INTO project;
    ELSE
      IF p_audience IS NULL OR p_audience NOT IN ('followers','community') THEN
        RAISE EXCEPTION 'Choose audience' USING ERRCODE='22023';
      END IF;
      resource:=p_scope||'/courses/'||cid::text;
      result:=public.community_posts_create_v2(p_actor,
        project.summary||E'\n\nCourse · '||course.title||CASE WHEN project.project_url IS NULL THEN '' ELSE E'\n'||resource END,
        p_audience,'resource','Course project · '||project.title,left(course.subject,100),coalesce(project.project_url,resource));
      UPDATE public.course_portfolio_projects SET post_id=(result->>'postId')::bigint,version=gen_random_uuid()
        WHERE submission_id=p_submission RETURNING * INTO project;
    END IF;
  END IF;
  RETURN jsonb_build_object('version',project.version);
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'Invalid project' USING ERRCODE='22023';
END;
$$;
REVOKE ALL ON FUNCTION public.course_portfolio(bigint,text,text,uuid,uuid,text,text,text,text,integer)
 FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_portfolio(bigint,text,text,uuid,uuid,text,text,text,text,integer) TO tulinkup_backend;
COMMIT;

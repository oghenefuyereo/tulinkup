BEGIN;
SET LOCAL lock_timeout = '5s';

-- Authoring only. Publishing, enrolment and payment are intentionally absent.
-- No new user role, tutor application, or tutoring-activity prerequisite.
CREATE TABLE public.learning_courses (
    course_id uuid PRIMARY KEY,
    tutor_id bigint NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150 AND title = btrim(title)),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000 AND description = btrim(description)),
    subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 100 AND subject = btrim(subject)),
    format text NOT NULL CHECK (format IN ('self_paced','live','hybrid')),
    level text NOT NULL CHECK (level IN ('all','beginner','intermediate','advanced')),
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','archived')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learning_courses_owner_list_idx
    ON public.learning_courses(tutor_id,status,updated_at DESC,course_id DESC);
ALTER TABLE public.learning_courses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.learning_courses FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;

CREATE FUNCTION public.course_can_manage(p_actor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
    SELECT EXISTS (
      SELECT 1 FROM public.users u
      JOIN public.tutor_profiles tp ON tp.user_id=u.id
      WHERE u.id=p_actor AND u.role='tutor' AND u.account_status='active'
        AND u.email_verified_at IS NOT NULL AND tp.approval_status='approved'
    );
$$;

-- Lock the eligibility records for writes so a concurrent suspension or
-- approval revocation cannot be crossed by a successful authoring mutation.
CREATE FUNCTION public.course_require_manager(p_actor bigint)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    PERFORM u.id FROM public.users u
      WHERE u.id=p_actor AND u.role='tutor' AND u.account_status='active'
        AND u.email_verified_at IS NOT NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course authoring unavailable.' USING ERRCODE='42501'; END IF;
    PERFORM tp.user_id FROM public.tutor_profiles tp
      WHERE tp.user_id=p_actor AND tp.approval_status='approved' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course authoring unavailable.' USING ERRCODE='42501'; END IF;
END;
$$;

CREATE FUNCTION public.course_draft_record(c public.learning_courses)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
    SELECT jsonb_build_object('courseId',(c).course_id,'title',(c).title,
      'description',(c).description,'subject',(c).subject,'format',(c).format,'level',(c).level,
      'status',(c).status,'revision',(c).revision,'createdAt',(c).created_at,'updatedAt',(c).updated_at);
$$;

CREATE FUNCTION public.course_workspace(p_actor bigint,p_status text,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v_can boolean; v_items jsonb; v_count integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_actor
        AND u.role IN ('student','tutor') AND u.account_status='active'
        AND u.email_verified_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Course access unavailable.' USING ERRCODE='42501'; END IF;
    IF p_status IS NULL OR p_status NOT IN ('draft','archived')
        OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30
        OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000
    THEN RAISE EXCEPTION 'Invalid course list.' USING ERRCODE='22023'; END IF;
    v_can:=public.course_can_manage(p_actor);
    IF NOT v_can THEN RETURN jsonb_build_object('canManage',false,'courses','[]'::jsonb,'hasMore',false,'nextOffset',NULL); END IF;
    -- Confirm authorization and owner-filter every row, including archived drafts.
    PERFORM public.course_require_manager(p_actor);
    WITH selected AS (
      SELECT public.course_draft_record(c) AS record,c.updated_at,c.course_id FROM public.learning_courses c
      WHERE c.tutor_id=p_actor AND c.status=p_status
      ORDER BY c.updated_at DESC,c.course_id DESC LIMIT (p_limit+1) OFFSET p_offset
    ), numbered AS (
      SELECT s.record,
        row_number() OVER (ORDER BY s.updated_at DESC,s.course_id DESC) AS n FROM selected s
    )
    SELECT COALESCE(jsonb_agg(record ORDER BY n) FILTER (WHERE n<=p_limit),'[]'::jsonb),
      count(*)::integer INTO v_items,v_count FROM numbered;
    RETURN jsonb_build_object('canManage',true,'courses',v_items,'hasMore',v_count>p_limit,
      'nextOffset',CASE WHEN v_count>p_limit AND p_offset+p_limit<=100000 THEN p_offset+p_limit ELSE NULL END);
END;
$$;

CREATE FUNCTION public.course_save_draft(p_actor bigint,p_course uuid,p_revision integer,
    p_title text,p_description text,p_subject text,p_format text,p_level text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
    PERFORM public.course_require_manager(p_actor);
    IF p_course IS NULL OR p_revision IS NULL OR p_revision<0
        OR p_title IS NULL OR char_length(p_title)>150 OR p_title !~ '[^[:space:]]'
        OR p_description IS NULL OR char_length(p_description)>2000
        OR p_subject IS NULL OR char_length(p_subject)>100 OR p_subject !~ '[^[:space:]]'
        OR p_format IS NULL OR p_format NOT IN ('self_paced','live','hybrid')
        OR p_level IS NULL OR p_level NOT IN ('all','beginner','intermediate','advanced')
    THEN RAISE EXCEPTION 'Invalid course information.' USING ERRCODE='22023'; END IF;
    p_title:=btrim(p_title); p_description:=btrim(p_description); p_subject:=btrim(p_subject);
    IF p_revision=0 THEN
        -- Client-generated UUID makes a retried create safe; it never grants
        -- access to a draft belonging to another tutor.
        INSERT INTO public.learning_courses(course_id,tutor_id,title,description,subject,format,level)
          VALUES(p_course,p_actor,p_title,p_description,p_subject,p_format,p_level)
          ON CONFLICT(course_id) DO NOTHING;
    END IF;
    SELECT * INTO c FROM public.learning_courses
      WHERE course_id=p_course AND tutor_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course not found.' USING ERRCODE='P0404'; END IF;
    IF c.status<>'draft' THEN RAISE EXCEPTION 'Course is not editable.' USING ERRCODE='P0409'; END IF;
    IF p_revision<>0 AND c.revision<>p_revision THEN
        RAISE EXCEPTION 'Course has changed.' USING ERRCODE='P0409';
    END IF;
    IF (c.title,c.description,c.subject,c.format,c.level) IS NOT DISTINCT FROM
        (p_title,p_description,p_subject,p_format,p_level)
    THEN RETURN public.course_draft_record(c); END IF;
    IF p_revision=0 THEN RAISE EXCEPTION 'Course already exists.' USING ERRCODE='P0409'; END IF;
    UPDATE public.learning_courses SET title=p_title,description=p_description,subject=p_subject,
      format=p_format,level=p_level,revision=revision+1,updated_at=clock_timestamp()
      WHERE course_id=p_course AND tutor_id=p_actor RETURNING * INTO c;
    RETURN public.course_draft_record(c);
END;
$$;

CREATE FUNCTION public.course_set_draft_status(p_actor bigint,p_course uuid,p_revision integer,p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.learning_courses%ROWTYPE;
BEGIN
    PERFORM public.course_require_manager(p_actor);
    IF p_course IS NULL OR p_revision IS NULL OR p_revision<1 OR p_status IS NULL OR p_status NOT IN ('draft','archived')
    THEN RAISE EXCEPTION 'Invalid draft status.' USING ERRCODE='22023'; END IF;
    SELECT * INTO c FROM public.learning_courses WHERE course_id=p_course AND tutor_id=p_actor FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Course not found.' USING ERRCODE='P0404'; END IF;
    IF c.revision<>p_revision THEN RAISE EXCEPTION 'Course has changed.' USING ERRCODE='P0409'; END IF;
    IF c.status=p_status THEN RETURN public.course_draft_record(c); END IF;
    UPDATE public.learning_courses SET status=p_status,revision=revision+1,updated_at=clock_timestamp()
      WHERE course_id=p_course AND tutor_id=p_actor RETURNING * INTO c;
    RETURN public.course_draft_record(c);
END;
$$;

REVOKE ALL ON FUNCTION public.course_can_manage(bigint), public.course_require_manager(bigint),
  public.course_draft_record(public.learning_courses), public.course_workspace(bigint,text,integer,integer),
  public.course_save_draft(bigint,uuid,integer,text,text,text,text,text),
  public.course_set_draft_status(bigint,uuid,integer,text)
  FROM PUBLIC,anon,authenticated,service_role,tulinkup_backend;
GRANT EXECUTE ON FUNCTION public.course_workspace(bigint,text,integer,integer),
  public.course_save_draft(bigint,uuid,integer,text,text,text,text,text),
  public.course_set_draft_status(bigint,uuid,integer,text) TO tulinkup_backend;
COMMIT;

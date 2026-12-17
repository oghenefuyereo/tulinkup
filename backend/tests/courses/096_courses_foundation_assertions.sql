-- Run after migration 096 in STAGING. Drafts and synthetic users roll back.
-- Requires two existing verified approved tutors; never modifies their profiles.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE course_096_results(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.course_assert(p_name text,p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.course_096_results(test_name,result)
    VALUES(p_name,CASE WHEN p_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.course_expect(p_name text,p_statement text,p_code text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE p_statement; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.course_assert(p_name,actual=p_code);
END;
$$;
DO $$
DECLARE
  tutors bigint[]; t bigint; other_t bigint;
  student bigint:=960000000000+floor(random()*10000000)::bigint;
  pending bigint:=student+1; unverified bigint:=student+2; admin bigint:=student+3; suspended bigint:=student+4;
  stamp text:=replace(gen_random_uuid()::text,'-','');
  c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); c3 uuid:=gen_random_uuid();
  v jsonb; x jsonb; r text; fn text; status_check boolean;
BEGIN
  SELECT array_agg(id ORDER BY id) INTO tutors FROM (
    SELECT DISTINCT u.id FROM public.users u JOIN public.tutor_profiles tp ON tp.user_id=u.id
      WHERE u.role='tutor' AND u.account_status='active' AND u.email_verified_at IS NOT NULL
      AND tp.approval_status='approved' ORDER BY u.id LIMIT 2
  ) eligible;
  IF coalesce(cardinality(tutors),0)<2 THEN
    RAISE EXCEPTION 'Verification needs two active, verified, approved tutor accounts in staging.';
  END IF;
  t:=tutors[1]; other_t:=tutors[2];
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Fixture learner',stamp||'-student@example.invalid','fixture-not-a-password','student','active',now()),
    (pending,'Fixture unapproved tutor',stamp||'-pending@example.invalid','fixture-not-a-password','tutor','active',now()),
    (unverified,'Fixture unverified tutor',stamp||'-unverified@example.invalid','fixture-not-a-password','tutor','active',NULL),
    (admin,'Fixture admin',stamp||'-admin@example.invalid','fixture-not-a-password','admin','active',now()),
    (suspended,'Fixture suspended tutor',stamp||'-suspended@example.invalid','fixture-not-a-password','tutor','suspended',now());

  PERFORM pg_temp.course_assert('Approved tutor can author without a separate role',public.course_can_manage(t));
  PERFORM pg_temp.course_assert('Second approved tutor can author',public.course_can_manage(other_t));
  PERFORM pg_temp.course_assert('Student cannot author',NOT public.course_can_manage(student));
  PERFORM pg_temp.course_assert('Unapproved tutor cannot author',NOT public.course_can_manage(pending));
  PERFORM pg_temp.course_assert('Unverified tutor cannot author',NOT public.course_can_manage(unverified));
  PERFORM pg_temp.course_assert('Suspended tutor cannot author',NOT public.course_can_manage(suspended));
  PERFORM pg_temp.course_assert('Administrator cannot author',NOT public.course_can_manage(admin));
  PERFORM pg_temp.course_assert('Student sees no private drafts',public.course_workspace(student,'draft',12,0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.course_assert('Student workspace has no authoring permission',public.course_workspace(student,'draft',12,0)->>'canManage'='false');
  PERFORM pg_temp.course_assert('Unapproved tutor sees no private drafts',public.course_workspace(pending,'draft',12,0)->'courses'='[]'::jsonb);
  PERFORM pg_temp.course_expect('Administrator workspace denied',format('SELECT public.course_workspace(%s,''draft'',12,0)',admin),'42501');
  PERFORM pg_temp.course_expect('Unverified workspace denied',format('SELECT public.course_workspace(%s,''draft'',12,0)',unverified),'42501');
  PERFORM pg_temp.course_expect('Suspended workspace denied',format('SELECT public.course_workspace(%s,''draft'',12,0)',suspended),'42501');

  v:=public.course_save_draft(t,c,0,'  Design basics  ','  Practical design  ',' Graphic design ','self_paced','all');
  PERFORM pg_temp.course_assert('Tutor creates a private self-paced draft',v->>'courseId'=c::text AND v->>'format'='self_paced' AND v->>'status'='draft');
  PERFORM pg_temp.course_assert('Course metadata trimmed',v->>'title'='Design basics' AND v->>'description'='Practical design' AND v->>'subject'='Graphic design');
  PERFORM pg_temp.course_assert('Correct owner stored',EXISTS(SELECT 1 FROM public.learning_courses WHERE course_id=c AND tutor_id=t));
  PERFORM pg_temp.course_assert('Initial revision is one',v->>'revision'='1');
  PERFORM pg_temp.course_assert('Draft response avoids private account details',NOT (v ?| ARRAY['email','password_hash','tutorId']));
  x:=public.course_save_draft(t,c,0,'Design basics','Practical design','Graphic design','self_paced','all');
  PERFORM pg_temp.course_assert('Retrying a create returns the same draft',x=v);
  PERFORM pg_temp.course_expect('Same create UUID with different payload denied',format('SELECT public.course_save_draft(%s,%L,0,''Different'','''',''Design'',''self_paced'',''all'')',t,c),'P0409');
  v:=public.course_save_draft(t,c2,0,'Live bootcamp','','Design','live','beginner');
  PERFORM pg_temp.course_assert('Same tutor creates live course',v->>'format'='live');
  v:=public.course_save_draft(t,c3,0,'Hybrid course','','Design','hybrid','advanced');
  PERFORM pg_temp.course_assert('Same tutor creates hybrid course',v->>'format'='hybrid');
  v:=public.course_workspace(t,'draft',30,0);
  PERFORM pg_temp.course_assert('Owner sees new private draft in workspace',EXISTS(SELECT 1 FROM jsonb_array_elements(v->'courses') item WHERE item->>'courseId'=c::text));
  v:=public.course_workspace(other_t,'draft',30,0);
  PERFORM pg_temp.course_assert('Other tutor cannot list owner drafts',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'courses') item WHERE item->>'courseId' IN(c::text,c2::text,c3::text)));
  v:=public.course_workspace(t,'draft',1,0);
  PERFORM pg_temp.course_assert('Pagination bounded and next page reported',jsonb_array_length(v->'courses')=1 AND v->>'hasMore'='true' AND v->>'nextOffset'='1');

  PERFORM pg_temp.course_expect('Other tutor cannot overwrite draft',format('SELECT public.course_save_draft(%s,%L,1,''Other title'','''',''Design'',''live'',''all'')',other_t,c),'P0404');
  PERFORM pg_temp.course_expect('Other tutor cannot claim known course UUID',format('SELECT public.course_save_draft(%s,%L,0,''Design basics'',''Practical design'',''Graphic design'',''self_paced'',''all'')',other_t,c),'P0404');
  PERFORM pg_temp.course_expect('Other tutor cannot archive draft',format('SELECT public.course_set_draft_status(%s,%L,1,''archived'')',other_t,c),'P0404');
  PERFORM pg_temp.course_expect('Student cannot save draft',format('SELECT public.course_save_draft(%s,%L,0,''Title'','''',''Design'',''live'',''all'')',student,gen_random_uuid()),'42501');
  PERFORM pg_temp.course_expect('Unapproved tutor cannot save draft',format('SELECT public.course_save_draft(%s,%L,0,''Title'','''',''Design'',''live'',''all'')',pending,gen_random_uuid()),'42501');
  PERFORM pg_temp.course_expect('Unverified tutor cannot save draft',format('SELECT public.course_save_draft(%s,%L,0,''Title'','''',''Design'',''live'',''all'')',unverified,gen_random_uuid()),'42501');
  PERFORM pg_temp.course_expect('Suspended tutor cannot save draft',format('SELECT public.course_save_draft(%s,%L,0,''Title'','''',''Design'',''live'',''all'')',suspended,gen_random_uuid()),'42501');
  PERFORM pg_temp.course_expect('Invalid format denied',format('SELECT public.course_save_draft(%s,%L,1,''Title'','''',''Design'',''fake'',''all'')',t,c),'22023');
  PERFORM pg_temp.course_expect('Blank title denied',format('SELECT public.course_save_draft(%s,%L,1,''  '','''',''Design'',''live'',''all'')',t,c),'22023');
  PERFORM pg_temp.course_expect('Excessive limit denied',format('SELECT public.course_workspace(%s,''draft'',31,0)',t),'22023');
  PERFORM pg_temp.course_expect('Published state denied before content phase',format('SELECT public.course_set_draft_status(%s,%L,1,''published'')',t,c),'22023');

  v:=public.course_save_draft(t,c,1,'Design fundamentals','Updated description','Design','hybrid','intermediate');
  PERFORM pg_temp.course_assert('Owner edits course and revision increments',v->>'revision'='2' AND v->>'title'='Design fundamentals' AND v->>'format'='hybrid');
  x:=public.course_save_draft(t,c,2,'Design fundamentals','Updated description','Design','hybrid','intermediate');
  PERFORM pg_temp.course_assert('Unchanged update is idempotent',x=v);
  PERFORM pg_temp.course_expect('Stale edit rejected',format('SELECT public.course_save_draft(%s,%L,1,''Stale'','''',''Design'',''live'',''all'')',t,c),'P0409');
  v:=public.course_set_draft_status(t,c,2,'archived');
  PERFORM pg_temp.course_assert('Owner archives without deleting',v->>'status'='archived' AND v->>'revision'='3');
  PERFORM pg_temp.course_expect('Archived draft cannot be edited',format('SELECT public.course_save_draft(%s,%L,3,''Title'','''',''Design'',''live'',''all'')',t,c),'P0409');
  v:=public.course_workspace(t,'archived',30,0);
  PERFORM pg_temp.course_assert('Archived draft is listed separately',EXISTS(SELECT 1 FROM jsonb_array_elements(v->'courses') item WHERE item->>'courseId'=c::text));
  v:=public.course_set_draft_status(t,c,3,'draft');
  PERFORM pg_temp.course_assert('Owner restores same draft without data loss',v->>'status'='draft' AND v->>'revision'='4' AND v->>'title'='Design fundamentals');

  PERFORM pg_temp.course_assert('RLS enabled on course drafts',(SELECT relrowsecurity FROM pg_class WHERE oid='public.learning_courses'::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.course_assert('No direct table/column access: '||r,
      NOT has_table_privilege(r,'public.learning_courses','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      AND NOT has_any_column_privilege(r,'public.learning_courses','SELECT,INSERT,UPDATE,REFERENCES'));
    FOREACH fn IN ARRAY ARRAY['public.course_workspace(bigint,text,integer,integer)',
      'public.course_save_draft(bigint,uuid,integer,text,text,text,text,text)',
      'public.course_set_draft_status(bigint,uuid,integer,text)'] LOOP
      PERFORM pg_temp.course_assert('RPC access: '||fn||' / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
    END LOOP;
    FOREACH fn IN ARRAY ARRAY['public.course_can_manage(bigint)','public.course_require_manager(bigint)','public.course_draft_record(public.learning_courses)'] LOOP
      PERFORM pg_temp.course_assert('Private helper restricted: '||fn||' / '||r,NOT has_function_privilege(r,fn,'EXECUTE'));
    END LOOP;
  END LOOP;
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed
FROM pg_temp.course_096_results ORDER BY n;
ROLLBACK;

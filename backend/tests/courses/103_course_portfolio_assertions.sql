-- Staging fixtures only. No notifications, provider calls or permanent learners.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE phase103(n integer GENERATED ALWAYS AS IDENTITY,test_name text,result text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.ok103(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO pg_temp.phase103(test_name,result) VALUES(label,CASE WHEN ok IS TRUE THEN 'PASS' ELSE 'FAIL' END);
END;
$$;
CREATE FUNCTION pg_temp.deny103(label text,stmt text,expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text:='00000';
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
  PERFORM pg_temp.ok103(label||CASE WHEN actual<>expected THEN ' (got '||actual||')' ELSE '' END,actual=expected);
END;
$$;
DO $$
DECLARE
  t bigint; other_t bigint; student bigint:=990000000000+floor(random()*10000000)::bigint;
  outsider bigint:=student+1; suspended bigint:=student+2;
  c uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
  sc text:='https://fixture-'||c::text||'.invalid';
  quiz jsonb:='{"title":"Colour","instructions":"Choose one","passPercent":70,"questions":[{"prompt":"Colour model for screens?","options":["RGB","CMYK"],"correct":0},{"prompt":"Which format scales?","options":["JPEG","SVG"],"correct":1}]}';
  brief jsonb:='{"title":"Flyer","instructions":"Design a flyer","criteria":"Contrast and hierarchy","points":50}';
  ver uuid; oldver uuid; pid bigint; a uuid; task uuid; sid103 uuid:=gen_random_uuid(); fresh uuid; v jsonb; r text; fn text; tab text;
BEGIN
  SELECT u.id INTO t FROM public.users u WHERE public.course_can_manage(u.id) LIMIT 1;
  IF t IS NULL THEN RAISE EXCEPTION 'An approved tutor is needed'; END IF;
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (student,'Activity learner',c::text||'-learner@example.invalid','fixture','student','active',now()),
    (outsider,'Other learner',c::text||'-other@example.invalid','fixture','student','active',now()),
    (suspended,'Suspended',c::text||'-suspended@example.invalid','fixture','student','suspended',now());
  PERFORM public.course_save_draft(t,c,0,'Design','Create a flyer','Graphic Design','self_paced','beginner');
  PERFORM public.course_content_apply(t,c,1,'module_add',jsonb_build_object('moduleId',m,'title','Design','description',''));
  PERFORM public.course_content_apply(t,c,2,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l,'title','Practice','body',''));
  PERFORM public.course_content_apply(t,c,3,'lesson_add',jsonb_build_object('moduleId',m,'lessonId',l2,'title','Review','body','Review notes'));
  task:=(public.course_activity_save(t,c,l,4,'project',NULL,brief)->>'activityId')::uuid;
  a:=(public.course_activity_save(t,c,l2,5,'final_project',NULL,brief)->>'activityId')::uuid;
  PERFORM public.course_publication(t,c,1,6,true,sc);
  PERFORM public.course_enrol(student,c,sc);
  PERFORM public.course_enrol(outsider,c,sc);
  PERFORM public.course_work(student,c,sc,'submit',task,sid103,'Private answer',NULL,NULL);
  PERFORM pg_temp.ok103('Pending work excluded',public.course_portfolio(student,sc,'available',NULL,NULL,NULL,NULL,NULL,NULL,0)->'items'='[]'::jsonb);
  PERFORM pg_temp.deny103('Pending save denied',format('SELECT public.course_portfolio(%s,%L,''save'',%L,NULL,''Flyer'',''Text'',NULL,NULL,NULL)',student,sc,sid103),'P0404');
  PERFORM public.course_work(t,c,sc,'grade',NULL,sid103,'Private feedback',NULL,45);
  fresh:=gen_random_uuid();
  PERFORM public.course_work(student,c,sc,'submit',a,fresh,'Private final',NULL,NULL);
  PERFORM public.course_work(t,c,sc,'grade',NULL,fresh,'Private feedback',NULL,49);
  v:=public.course_portfolio(student,sc,'available',NULL,NULL,NULL,NULL,NULL,NULL,0);
  PERFORM pg_temp.ok103('Project and final project eligible',jsonb_array_length(v->'items')=2);
  PERFORM pg_temp.ok103('No private work fields',v::text NOT LIKE '%Private%' AND v::text NOT LIKE '%marks%' AND v::text NOT LIKE '%file_key%');
  PERFORM pg_temp.ok103('Peer isolation',public.course_portfolio(outsider,sc,'available',NULL,NULL,NULL,NULL,NULL,NULL,0)->'items'='[]'::jsonb);
  PERFORM pg_temp.deny103('Suspended account denied',format('SELECT public.course_portfolio(%s,%L,''saved'',NULL,NULL,NULL,NULL,NULL,NULL,0)',suspended,sc),'42501');
  PERFORM pg_temp.deny103('Wrong scope',format('SELECT public.course_portfolio(%s,%L,''save'',%L,NULL,''Flyer'',''Text'',NULL,NULL,NULL)',student,sc||'x',sid103),'P0404');
  PERFORM pg_temp.deny103('Tutor cannot claim work',format('SELECT public.course_portfolio(%s,%L,''save'',%L,NULL,''Flyer'',''Text'',NULL,NULL,NULL)',t,sc,sid103),'P0404');
  PERFORM pg_temp.deny103('Unsafe URL',format('SELECT public.course_portfolio(%s,%L,''save'',%L,NULL,''Flyer'',''Text'',''javascript:foo'',NULL,NULL)',student,sc,sid103),'22023');
  PERFORM pg_temp.deny103('Blank title',format('SELECT public.course_portfolio(%s,%L,''save'',%L,NULL,'' '',''Text'',NULL,NULL,NULL)',student,sc,sid103),'22023');
  ver:=(public.course_portfolio(student,sc,'save',sid103,NULL,'Flyer','First draft',NULL,NULL,NULL)->>'version')::uuid;
  PERFORM pg_temp.ok103('Private by default',ver IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.community_posts WHERE author_id=student));
  PERFORM pg_temp.ok103('Saved excluded from candidates',jsonb_array_length(public.course_portfolio(student,sc,'available',NULL,NULL,NULL,NULL,NULL,NULL,0)->'items')=1);
  PERFORM pg_temp.ok103('Saved hidden from peer',public.course_portfolio(outsider,sc,'saved',NULL,NULL,NULL,NULL,NULL,NULL,0)->'items'='[]'::jsonb);
  oldver:=ver;
  ver:=(public.course_portfolio(student,sc,'save',sid103,ver,'Event flyer','I built a poster','https://example.org/design',NULL,NULL)->>'version')::uuid;
  PERFORM pg_temp.ok103('Edit changes version',ver<>oldver);
  PERFORM pg_temp.deny103('Stale preview rejected',format('SELECT public.course_portfolio(%s,%L,''share'',%L,%L,NULL,NULL,NULL,''community'',NULL)',student,sc,sid103,oldver),'P0409');
  PERFORM pg_temp.deny103('Peer cannot share',format('SELECT public.course_portfolio(%s,%L,''share'',%L,%L,NULL,NULL,NULL,''community'',NULL)',outsider,sc,sid103,ver),'P0404');
  PERFORM pg_temp.deny103('Invalid audience',format('SELECT public.course_portfolio(%s,%L,''share'',%L,%L,NULL,NULL,NULL,''public'',NULL)',student,sc,sid103,ver),'22023');
  oldver:=ver;
  ver:=(public.course_portfolio(student,sc,'share',sid103,ver,NULL,NULL,NULL,'followers',NULL)->>'version')::uuid;
  SELECT post_id INTO pid FROM public.course_portfolio_projects WHERE submission_id=sid103;
  PERFORM pg_temp.ok103('Native resource links project',EXISTS(SELECT 1 FROM public.community_posts WHERE id=pid AND author_id=student AND post_type='resource'
    AND resource_url='https://example.org/design' AND visibility='followers' AND content LIKE '%I built a poster%' AND content NOT LIKE '%Private%' AND content LIKE '%'||c::text||'%'));
  PERFORM pg_temp.ok103('Stranger outside followers',NOT public.community_posts_can_view(outsider,student,'followers'));
  PERFORM pg_temp.deny103('Duplicate request rejected',format('SELECT public.course_portfolio(%s,%L,''share'',%L,%L,NULL,NULL,NULL,''followers'',NULL)',student,sc,sid103,oldver),'P0409');
  PERFORM pg_temp.deny103('No double share',format('SELECT public.course_portfolio(%s,%L,''share'',%L,%L,NULL,NULL,NULL,''community'',NULL)',student,sc,sid103,ver),'P0409');
  PERFORM pg_temp.ok103('Single active post',(SELECT count(*)=1 FROM public.community_posts WHERE author_id=student AND deleted_at IS NULL));
  PERFORM pg_temp.deny103('Peer cannot withdraw',format('SELECT public.course_portfolio(%s,%L,''withdraw'',%L,%L,NULL,NULL,NULL,NULL,NULL)',outsider,sc,sid103,ver),'P0404');
  ver:=(public.course_portfolio(student,sc,'withdraw',sid103,ver,NULL,NULL,NULL,NULL,NULL)->>'version')::uuid;
  PERFORM pg_temp.ok103('Withdraw deletes only linked post',(SELECT deleted_at IS NOT NULL FROM public.community_posts WHERE id=pid));
  PERFORM pg_temp.ok103('Private copy retained',public.course_portfolio(student,sc,'saved',NULL,NULL,NULL,NULL,NULL,NULL,0)#>>'{items,0,title}'='Event flyer');
  ver:=(public.course_portfolio(student,sc,'save',sid103,ver,'Event flyer','Updated poster',NULL,NULL,NULL)->>'version')::uuid;
  ver:=(public.course_portfolio(student,sc,'share',sid103,ver,NULL,NULL,NULL,'community',NULL)->>'version')::uuid;
  SELECT post_id INTO pid FROM public.course_portfolio_projects WHERE submission_id=sid103;
  PERFORM pg_temp.ok103('Without project URL link to course',(SELECT resource_url=sc||'/courses/'||c::text FROM public.community_posts WHERE id=pid));
  INSERT INTO public.student_community_preferences(user_id,discoverable,private_account) VALUES(student,true,false)
    ON CONFLICT(user_id) DO UPDATE SET discoverable=true,private_account=false;
  PERFORM pg_temp.ok103('Community visible per account settings',public.community_posts_can_view(outsider,student,'community'));
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(student,outsider);
  PERFORM pg_temp.ok103('Blocked viewer denied',NOT public.community_posts_can_view(outsider,student,'community'));
  PERFORM public.community_posts_delete(student,pid);
  PERFORM pg_temp.ok103('Native post deletion reflected',public.course_portfolio(student,sc,'saved',NULL,NULL,NULL,NULL,NULL,NULL,0)#>>'{items,0,audience}' IS NULL);
  ver:=(public.course_portfolio(student,sc,'share',sid103,ver,NULL,NULL,NULL,'followers',NULL)->>'version')::uuid;
  PERFORM public.course_publication(t,c,2,6,false,sc);
  PERFORM public.course_portfolio(student,sc,'remove',sid103,ver,NULL,NULL,NULL,NULL,NULL);
  PERFORM pg_temp.ok103('Removal after unpublish',NOT EXISTS(SELECT 1 FROM public.course_portfolio_projects WHERE submission_id=sid103));
  PERFORM pg_temp.ok103('No remaining active posts',NOT EXISTS(SELECT 1 FROM public.community_posts WHERE author_id=student AND deleted_at IS NULL));
  PERFORM pg_temp.ok103('Original work untouched',EXISTS(SELECT 1 FROM public.course_submissions WHERE submission_id=sid103 AND response='Private answer' AND marks=45 AND feedback='Private feedback'));
  tab:='public.course_portfolio_projects';
  fn:='public.course_portfolio(bigint,text,text,uuid,uuid,text,text,text,text,integer)';
  PERFORM pg_temp.ok103('Portfolio RLS',(SELECT relrowsecurity FROM pg_class WHERE oid=tab::regclass));
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.ok103('Private table / '||r,NOT has_table_privilege(r,tab,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_any_column_privilege(r,tab,'SELECT,INSERT,UPDATE'));
    PERFORM pg_temp.ok103('RPC / '||r,has_function_privilege(r,fn,'EXECUTE')=(r='tulinkup_backend'));
  END LOOP;
END;
$$;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE failed text;
BEGIN
 SELECT string_agg(test_name,', ' ORDER BY n) INTO failed FROM pg_temp.phase103 WHERE result<>'PASS';
 IF failed IS NOT NULL THEN RAISE EXCEPTION 'Verification failed %',failed; END IF;
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.phase103 ORDER BY n;
ROLLBACK;

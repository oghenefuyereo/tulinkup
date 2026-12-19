-- Run after migration 142; all test fixtures roll back.
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE FUNCTION pg_temp.ok142(label text,ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Phase 142 failed: %',label; END IF; END $$;
DO $$
DECLARE uid bigint:=992000000000+floor(random()*10000000)::bigint; c uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
 (uid,'Educator fixture',c||'@example.invalid','fixture','student','active',now()),
 (uid+1,'Other fixture',c||'-other@example.invalid','fixture','student','active',now());
 PERFORM pg_temp.ok142('no approval',NOT public.course_can_manage(uid));
 INSERT INTO public.tutor_applications(tutor_user_id,revision,answers,declared,environment) VALUES(uid,1,'{}',false,'live');
 INSERT INTO public.tutor_profiles(user_id,title,location,bio,qualifications,experience,hourly_rate,subject,approval_status)
 VALUES(uid,'Instructor','Ontario','Fixture biography for testing','Fixture','Fixture',0,'Design','pending');
 PERFORM pg_temp.ok142('draft cannot author',NOT public.course_can_manage(uid));
 UPDATE public.tutor_applications SET answers='{"experience":"Fixture","motivation":"Fixture","teachingApproach":"Fixture","professionalBoundaries":"Fixture","safeguarding":"Fixture"}',declared=true,status='submitted',submitted_at=now() WHERE tutor_user_id=uid;
 PERFORM pg_temp.ok142('pending cannot author',NOT public.course_can_manage(uid));
 UPDATE public.tutor_profiles SET approval_status='approved' WHERE user_id=uid;
 PERFORM pg_temp.ok142('approved learner can author',public.course_can_manage(uid));
 PERFORM public.course_save_draft(uid,c,0,'Fixture educator course','Private fixture','Design','self_paced','all');
 PERFORM pg_temp.ok142('same account remains student',(SELECT role FROM public.users WHERE id=uid)='student');
 PERFORM pg_temp.ok142('course belongs to same account',(SELECT tutor_id FROM public.learning_courses WHERE course_id=c)=uid);
 PERFORM pg_temp.ok142('another learner cannot author',NOT public.course_can_manage(uid+1));
 UPDATE public.tutor_profiles SET approval_status='rejected' WHERE user_id=uid;
 PERFORM pg_temp.ok142('approval revoked',NOT public.course_can_manage(uid));
 BEGIN PERFORM public.course_require_manager(uid); RAISE EXCEPTION 'Revoked author allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.tutor_profiles SET approval_status='approved' WHERE user_id=uid;
 UPDATE public.users SET email_verified_at=NULL WHERE id=uid;
 PERFORM pg_temp.ok142('unverified cannot author',NOT public.course_can_manage(uid));
 UPDATE public.users SET email_verified_at=now(),account_status='suspended' WHERE id=uid;
 PERFORM pg_temp.ok142('suspended cannot author',NOT public.course_can_manage(uid));
 PERFORM pg_temp.ok142('backend helper available',has_function_privilege('tulinkup_backend','public.personal_educator_course_access(bigint)','EXECUTE'));
 PERFORM pg_temp.ok142('anonymous helper denied',NOT has_function_privilege('anon','public.personal_educator_course_access(bigint)','EXECUTE') AND NOT has_function_privilege('authenticated','public.personal_educator_application_status(bigint)','EXECUTE'));
END $$;
SELECT 'Phase 142 assertions passed' AS result;
ROLLBACK;

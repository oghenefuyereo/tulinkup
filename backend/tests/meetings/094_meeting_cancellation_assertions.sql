-- Staging verification after 094. Synthetic users/meetings only, rolled back.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL TIME ZONE 'UTC';
CREATE TEMP TABLE meeting_094_results(n INTEGER GENERATED ALWAYS AS IDENTITY,test_name TEXT,result TEXT) ON COMMIT DROP;
CREATE FUNCTION pg_temp.assert_cancel(p_name TEXT,p_ok BOOLEAN) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN INSERT INTO pg_temp.meeting_094_results(test_name,result) VALUES(p_name,CASE WHEN p_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END); END;
$$;
CREATE FUNCTION pg_temp.cancel_fixture_invite(p_host BIGINT,p_meeting UUID,p_email TEXT,p_digest TEXT,p_token TEXT,p_sent BOOLEAN)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v JSONB; i UUID;
BEGIN
  v:=public.meeting_create_invitation_link(p_host,p_meeting,'email',p_token,p_email,p_digest);
  IF v->>'deliver'<>'true' THEN RAISE EXCEPTION 'Synthetic invite was suppressed'; END IF;
  i:=(v->>'invitationId')::UUID;
  PERFORM public.meeting_register_invitation_notice(p_host,p_meeting,i,p_email,repeat('X',100));
  IF p_sent THEN UPDATE public.meeting_notification_jobs SET status='sent',attempts=1,completed_at=clock_timestamp() WHERE invitation_id=i AND event_type='email_invitation'; END IF;
  RETURN i;
END;
$$;
CREATE FUNCTION pg_temp.cancel_fixture_lease(p_job UUID) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE l UUID:=gen_random_uuid();
BEGIN
  UPDATE public.meeting_notification_jobs SET status='leased',attempts=1,lease_id=l,lease_until=clock_timestamp()+interval '2 minutes',completed_at=NULL WHERE job_id=p_job;
  IF NOT FOUND THEN RAISE EXCEPTION 'Synthetic job missing'; END IF;
  RETURN l;
END;
$$;
DO $$
DECLARE
  h BIGINT:=940000000000+floor(random()*10000000)::BIGINT;
  a BIGINT:=h+1; d BIGINT:=h+2; b BIGINT:=h+3; r BIGINT:=h+4; o BIGINT:=h+5;
  stamp TEXT:=replace(gen_random_uuid()::TEXT,'-','');
  s TEXT:='https://cancel-fixture-'||stamp||'.example.invalid';
  n TIMESTAMPTZ:=clock_timestamp();
  booking_day DATE:=(clock_timestamp() AT TIME ZONE 'UTC')::DATE+7;
  slug TEXT:='cancel-test-'||stamp;
  ext TEXT:=stamp||'-external@example.invalid';
  reg TEXT:=stamp||'-r@example.invalid';
  tokens TEXT[]:=ARRAY[]::TEXT[]; k INTEGER;
  m UUID; m2 UUID; m3 UUID; appointment UUID; x1 UUID; x2 UUID; stopped UUID; unsent UUID; registered UUID; flight UUID;
  chosen UUID; chosen_token TEXT; job UUID; lease UUID; host_job UUID; v JSONB; z JSONB; role_name TEXT;
BEGIN
  FOR k IN 1..6 LOOP tokens:=array_append(tokens,encode(sha256(convert_to(stamp||k::TEXT,'UTF8')),'hex')); END LOOP;
  PERFORM set_config('tulinkup.meeting_notification_scope',s,true);
  PERFORM set_config('tulinkup.meeting_notifications_enabled','true',true);
  PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','true',true);
  INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at) OVERRIDING SYSTEM VALUE VALUES
    (h,'Fixture host',stamp||'-h@example.invalid','fixture-not-a-password','student','active',now()),
    (a,'Accepted guest',stamp||'-a@example.invalid','fixture-not-a-password','student','active',now()),
    (d,'Direct invitee',stamp||'-d@example.invalid','fixture-not-a-password','student','active',now()),
    (b,'Block fixture',stamp||'-b@example.invalid','fixture-not-a-password','student','active',now()),
    (r,'Registered email invitee',reg,'fixture-not-a-password','tutor','active',now()),
    (o,'Other host',stamp||'-o@example.invalid','fixture-not-a-password','student','active',now());
  PERFORM public.meeting_set_preferences(a,false,'everyone','UTC');
  PERFORM public.meeting_set_preferences(d,false,'everyone','UTC');
  PERFORM public.meeting_set_preferences(b,false,'everyone','UTC');
  PERFORM public.meeting_set_preferences(r,false,'everyone','UTC');
  v:=public.meeting_create(h,'Cancellation fixture','','scheduled','group',n+interval '45 minutes',30,12); m:=(v->>'meetingId')::UUID;
  PERFORM public.meeting_invite(h,m,a); PERFORM public.meeting_respond(a,m,'accept');
  PERFORM public.meeting_invite(h,m,d); PERFORM public.meeting_invite(h,m,b);
  x1:=pg_temp.cancel_fixture_invite(h,m,ext,repeat('a',64),tokens[1],true);
  x2:=pg_temp.cancel_fixture_invite(h,m,ext,repeat('a',64),tokens[2],true);
  stopped:=pg_temp.cancel_fixture_invite(h,m,stamp||'-stopped@example.invalid',repeat('b',64),tokens[3],true);
  unsent:=pg_temp.cancel_fixture_invite(h,m,stamp||'-unsent@example.invalid',repeat('c',64),tokens[4],false);
  registered:=pg_temp.cancel_fixture_invite(h,m,reg,repeat('d',64),tokens[5],true);
  PERFORM public.meeting_stop_email_invitation(tokens[3]);
  PERFORM public.meeting_discover_notices();
  PERFORM public.meeting_cancel(h,m);
  PERFORM pg_temp.assert_cancel('Meeting status is cancelled',EXISTS(SELECT 1 FROM public.meeting_meetings WHERE meeting_id=m AND status='cancelled'));
  PERFORM pg_temp.assert_cancel('Host, accepted and direct invited accounts get exactly one cancellation each',4=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type='meeting_cancelled' AND recipient_user_id IN(h,a,d,b)));
  PERFORM pg_temp.assert_cancel('Registered email-only invitee has one address-bound cancellation, not a duplicate account job',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE invitation_id=registered AND event_type='email_cancelled') AND NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m AND recipient_user_id=r AND event_type='meeting_cancelled'));
  PERFORM pg_temp.assert_cancel('Two delivered links to the same address create one cancellation',1=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type='email_cancelled' AND recipient_key='e:'||repeat('a',64)));
  PERFORM pg_temp.assert_cancel('Stopped or never-delivered invite gets no cancellation',NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE invitation_id IN(stopped,unsent) AND event_type='email_cancelled'));
  PERFORM pg_temp.assert_cancel('Six total cancellation jobs',6=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type IN('meeting_cancelled','email_cancelled')));
  PERFORM pg_temp.assert_cancel('Existing registered in-app cancellation preserved',EXISTS(SELECT 1 FROM public.in_app_notifications WHERE scope=s AND recipient_user_id=a AND event_type='meeting_cancelled'));
  PERFORM public.meeting_cancel(h,m);
  PERFORM pg_temp.assert_cancel('Idempotent repeat cancellation does not enqueue again',6=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type IN('meeting_cancelled','email_cancelled')));
  -- Old worker can neither claim new cancellation jobs nor enqueue them.
  UPDATE public.meeting_notification_jobs SET next_attempt_at=n+interval '2 days' WHERE scope=s;
  SELECT job_id INTO host_job FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type='meeting_cancelled' AND recipient_user_id=h;
  UPDATE public.meeting_notification_jobs SET next_attempt_at=n WHERE job_id=host_job;
  PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','false',true);
  PERFORM pg_temp.assert_cancel('Old worker does not claim cancellation jobs',public.meeting_claim_notice()->'job'='null'::JSONB);
  PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','true',true);
  v:=public.meeting_claim_notice(); job:=(v->'job'->>'jobId')::UUID; lease:=(v->'job'->>'leaseId')::UUID;
  PERFORM pg_temp.assert_cancel('Updated worker claims cancellation',job=host_job AND v->'job'->>'eventType'='meeting_cancelled');
  z:=public.meeting_authorize_notice(job,lease,NULL,NULL);
  PERFORM pg_temp.assert_cancel('Cancellation authorization returns host address',z->>'deliver'='true' AND z->>'email'=stamp||'-h@example.invalid');
  PERFORM pg_temp.assert_cancel('Completion records sent',public.meeting_finish_notice(job,lease,'sent')->>'updated'='true');
  SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type='meeting_cancelled' AND recipient_user_id=b;
  lease:=pg_temp.cancel_fixture_lease(job);
  INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(h,b);
  PERFORM pg_temp.assert_cancel('Blocking after cancellation suppresses queued participant email',public.meeting_authorize_notice(job,lease,NULL,NULL)->>'deliver'='false');
  PERFORM public.meeting_finish_notice(job,lease,'skipped');
  -- Discovery must keep the chosen encrypted payload until cancellation finishes.
  SELECT job_id,invitation_id INTO job,chosen FROM public.meeting_notification_jobs WHERE meeting_id=m AND event_type='email_cancelled' AND recipient_key='e:'||repeat('a',64);
  chosen_token:=CASE WHEN chosen=x1 THEN tokens[1] ELSE tokens[2] END;
  PERFORM public.meeting_discover_notices();
  PERFORM pg_temp.assert_cancel('Pending cancellation retains required encrypted data',EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=chosen));
  PERFORM pg_temp.assert_cancel('Unused encrypted invitation data is deleted',NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id IN(stopped,unsent) OR (invitation_id IN(x1,x2) AND invitation_id<>chosen)));
  lease:=pg_temp.cancel_fixture_lease(job);
  z:=public.meeting_authorize_notice(job,lease,ext,chosen_token);
  PERFORM pg_temp.assert_cancel('External cancellation authorized for delivered invitation',z->>'deliver'='true' AND z->>'email'=ext AND z->>'eventType'='email_cancelled');
  PERFORM pg_temp.assert_cancel('Wrong token digest denied',public.meeting_authorize_notice(job,lease,ext,tokens[3])->>'deliver'='false');
  PERFORM pg_temp.assert_cancel('Wrong lease denied',public.meeting_authorize_notice(job,gen_random_uuid(),ext,chosen_token)->>'deliver'='false');
  PERFORM public.meeting_finish_notice(job,lease,'retry');
  PERFORM public.meeting_discover_notices();
  PERFORM pg_temp.assert_cancel('Retry retains encrypted data',EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=chosen));
  lease:=pg_temp.cancel_fixture_lease(job); PERFORM public.meeting_finish_notice(job,lease,'sent');
  PERFORM public.meeting_discover_notices();
  PERFORM pg_temp.assert_cancel('Sent cancellation deletes encrypted data on discovery',NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=chosen));
  SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=registered AND event_type='email_cancelled';
  lease:=pg_temp.cancel_fixture_lease(job);
  PERFORM pg_temp.assert_cancel('Eligible registered email-only invitee authorized',public.meeting_authorize_notice(job,lease,reg,tokens[5])->>'deliver'='true');
  PERFORM public.meeting_set_preferences(r,false,'nobody','UTC');
  PERFORM pg_temp.assert_cancel('Changed privacy suppresses pending cancellation',public.meeting_authorize_notice(job,lease,reg,tokens[5])->>'deliver'='false');
  PERFORM public.meeting_set_preferences(r,false,'everyone','UTC');
  PERFORM public.meeting_stop_email_invitation(tokens[5]);
  PERFORM pg_temp.assert_cancel('Recipient opt-out after cancellation suppresses email',public.meeting_authorize_notice(job,lease,reg,tokens[5])->>'deliver'='false');
  PERFORM public.meeting_discover_notices();
  PERFORM pg_temp.assert_cancel('Opt-out deletes retained encrypted data',NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=registered));
  SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE meeting_id=m AND recipient_user_id=a AND event_type='meeting_reminder_60';
  lease:=pg_temp.cancel_fixture_lease(job);
  PERFORM pg_temp.assert_cancel('Previously queued reminder cannot send after cancellation',public.meeting_authorize_notice(job,lease,NULL,NULL)->>'deliver'='false');
  -- Instant meeting: invitation already claimed by another worker.
  v:=public.meeting_create(o,'Instant cancellation fixture','','instant','group',NULL,30,5); m2:=(v->>'meetingId')::UUID;
  flight:=pg_temp.cancel_fixture_invite(o,m2,stamp||'-flight@example.invalid',repeat('e',64),tokens[6],false);
  SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=flight AND event_type='email_invitation';
  lease:=pg_temp.cancel_fixture_lease(job);
  PERFORM public.meeting_cancel(o,m2);
  PERFORM pg_temp.assert_cancel('Instant meeting cancellation queued for host',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND recipient_user_id=o AND event_type='meeting_cancelled'));
  PERFORM pg_temp.assert_cancel('In-flight invitation cancellation waits for initial lease',EXISTS(SELECT 1 FROM public.meeting_notification_jobs cj JOIN public.meeting_notification_jobs ij ON ij.invitation_id=cj.invitation_id WHERE cj.invitation_id=flight AND cj.event_type='email_cancelled' AND ij.event_type='email_invitation' AND cj.next_attempt_at>=ij.lease_until));
  PERFORM public.meeting_finish_notice(job,lease,'sent');
  SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=flight AND event_type='email_cancelled';
  lease:=pg_temp.cancel_fixture_lease(job);
  PERFORM pg_temp.assert_cancel('In-flight invitation accepted before cancellation authorization permits notice',public.meeting_authorize_notice(job,lease,stamp||'-flight@example.invalid',tokens[6])->>'deliver'='true');
  -- Appointment cancelled by the booker: same trigger, both parties notified.
  PERFORM public.meeting_set_preferences(h,true,'nobody','UTC');
  PERFORM public.meeting_set_booking_link(h,slug,'Free appointment','',true);
  PERFORM public.meeting_set_availability(h,NULL,extract(isodow FROM booking_day)::INTEGER,TIME '09:00',TIME '12:00',true);
  v:=public.meeting_book_appointment(o,slug,h,(booking_day+TIME '09:00') AT TIME ZONE 'UTC',30); appointment:=(v->>'meetingId')::UUID;
  PERFORM public.meeting_cancel_appointment(o,appointment);
  PERFORM pg_temp.assert_cancel('Appointment cancellation emails both original parties',2=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=appointment AND event_type='meeting_cancelled' AND recipient_user_id IN(h,o)));
  PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','false',true);
  v:=public.meeting_create(h,'Legacy worker fixture','','scheduled','one_on_one',n+interval '2 hours',30,2); m3:=(v->>'meetingId')::UUID;
  PERFORM public.meeting_cancel(h,m3);
  PERFORM pg_temp.assert_cancel('Old backend does not enqueue unsupported types',NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m3 AND event_type IN('meeting_cancelled','email_cancelled')));
  PERFORM set_config('tulinkup.meeting_cancellation_notices_enabled','true',true);
  PERFORM set_config('tulinkup.meeting_notification_scope',s||'-other',true);
  PERFORM pg_temp.assert_cancel('Other scope cannot claim fixture jobs',public.meeting_claim_notice()->'job'='null'::JSONB);
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
    PERFORM pg_temp.assert_cancel('Private cancellation helper not executable: '||role_name,NOT has_function_privilege(role_name,'public.meeting_notice_cancelled()','EXECUTE'));
    PERFORM pg_temp.assert_cancel('Queue table remains inaccessible: '||role_name,NOT has_table_privilege(role_name,'public.meeting_notification_jobs','SELECT,INSERT,UPDATE,DELETE'));
  END LOOP;
  PERFORM pg_temp.assert_cancel('Backend retains worker RPC permission',has_function_privilege('tulinkup_backend','public.meeting_authorize_notice(uuid,uuid,text,text)','EXECUTE'));
  PERFORM pg_temp.assert_cancel('Unauthorized roles cannot authorize worker emails',NOT has_function_privilege('authenticated','public.meeting_authorize_notice(uuid,uuid,text,text)','EXECUTE') AND NOT has_function_privilege('anon','public.meeting_authorize_notice(uuid,uuid,text,text)','EXECUTE'));
END;
$$;
SELECT test_name,result,count(*) OVER() AS total_tests,count(*) FILTER(WHERE result='PASS') OVER() AS total_passed FROM pg_temp.meeting_094_results ORDER BY n;
ROLLBACK;

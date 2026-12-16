-- Run against staging AFTER 093. All synthetic records are rolled back.
-- No existing records are edited or deleted. Identity counters may advance.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE meeting_093_results (
    n INTEGER GENERATED ALWAYS AS IDENTITY,
    test_name TEXT NOT NULL,
    result TEXT NOT NULL,
    detail TEXT
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.meeting_assert(p_name TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO pg_temp.meeting_093_results(test_name, result, detail)
    VALUES (p_name, CASE WHEN p_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END, p_detail);
END;
$$;

CREATE FUNCTION pg_temp.meeting_expect_error(p_name TEXT, p_sql TEXT, p_code TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_code TEXT; v_message TEXT;
BEGIN
    -- Always roll back the attempted command, even if it unexpectedly succeeds.
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION 'Expected command to fail' USING ERRCODE = 'P0999';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT;
    END;
    PERFORM pg_temp.meeting_assert(p_name, v_code = p_code, v_code || ': ' || v_message);
END;
$$;

DO $$
DECLARE
    h BIGINT:=930000000000+floor(random()*10000000)::BIGINT;
    b BIGINT:=h+1; c BIGINT:=h+2; o BIGINT:=h+3;
    stamp TEXT:=replace(gen_random_uuid()::TEXT,'-','');
    fixture_scope TEXT:='https://notice-fixture-'||stamp||'.example.invalid';
    n TIMESTAMPTZ:=clock_timestamp();
    m1 UUID; m2 UUID; m3 UUID; m4 UUID;
    v JSONB; z JSONB; i_registered UUID; i_external UUID; i_share UUID;
    job UUID; lease UUID; r TEXT; sig TEXT;
    t1 TEXT:=encode(sha256(convert_to(stamp||'1','UTF8')),'hex');
    t2 TEXT:=encode(sha256(convert_to(stamp||'2','UTF8')),'hex');
    t3 TEXT:=encode(sha256(convert_to(stamp||'3','UTF8')),'hex');
    t4 TEXT:=encode(sha256(convert_to(stamp||'4','UTF8')),'hex');
    t5 TEXT:=encode(sha256(convert_to(stamp||'5','UTF8')),'hex');
    t6 TEXT:=encode(sha256(convert_to(stamp||'6','UTF8')),'hex');
    ext_email TEXT:=stamp||'-external@example.invalid';
BEGIN
    PERFORM set_config('tulinkup.meeting_notification_scope',fixture_scope,true);
    PERFORM set_config('tulinkup.meeting_notifications_enabled','true',true);
    INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at)
    OVERRIDING SYSTEM VALUE VALUES
      (h,'Fixture host',stamp||'-h@example.invalid','fixture-not-a-password','student','active',now()),
      (b,'Fixture participant',stamp||'-b@example.invalid','fixture-not-a-password','student','active',now()),
      (c,'Fixture registered invitee',stamp||'-c@example.invalid','fixture-not-a-password','tutor','active',now()),
      (o,'Fixture other',stamp||'-o@example.invalid','fixture-not-a-password','student','active',now());
    PERFORM public.meeting_set_preferences(b,FALSE,'everyone','UTC');
    PERFORM public.meeting_set_preferences(c,FALSE,'everyone','UTC');
    v:=public.meeting_create(h,'Host confirmation fixture','','scheduled','group',n+interval '50 minutes',15,5);
    m1:=(v->>'meetingId')::UUID;
    PERFORM pg_temp.meeting_assert('Host receives scheduled in-app notification',1=(SELECT count(*) FROM public.in_app_notifications WHERE scope=fixture_scope AND recipient_user_id=h AND event_type='meeting_scheduled'));
    PERFORM pg_temp.meeting_assert('Host scheduled email queued',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m1 AND recipient_user_id=h AND event_type='meeting_scheduled' AND status='pending'));
    PERFORM public.meeting_invite(h,m1,b);
    PERFORM pg_temp.meeting_assert('Direct account invitation creates email job',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m1 AND recipient_user_id=b AND event_type='meeting_invitation'));
    PERFORM pg_temp.meeting_assert('Direct account invitation creates in-app notice',EXISTS(SELECT 1 FROM public.in_app_notifications WHERE recipient_user_id=b AND event_type='meeting_invitation'));
    PERFORM public.meeting_respond(b,m1,'accept');
    PERFORM pg_temp.meeting_assert('Participant acceptance creates confirmation email',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m1 AND recipient_user_id=b AND event_type='meeting_join_confirmed'));
    PERFORM pg_temp.meeting_assert('Participant acceptance creates in-app confirmation',EXISTS(SELECT 1 FROM public.in_app_notifications WHERE recipient_user_id=b AND event_type='meeting_join_confirmed'));
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('One-hour reminders for host and accepted participant',2=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m1 AND event_type='meeting_reminder_60'));
    PERFORM pg_temp.meeting_assert('One-hour in-app reminders for both accounts',2=(SELECT count(*) FROM public.in_app_notifications WHERE recipient_user_id IN (h,b) AND event_type='meeting_reminder_60'));
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('One-hour reminder discovery idempotent',2=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m1 AND event_type='meeting_reminder_60'));
    v:=public.meeting_create(h,'15-minute fixture','','scheduled','group',n+interval '10 minutes',15,5);
    m2:=(v->>'meetingId')::UUID;
    v:=public.meeting_create_invitation_link(h,m2,'email',t1,stamp||'-c@example.invalid',repeat('a',64));
    i_registered:=(v->>'invitationId')::UUID;
    PERFORM pg_temp.meeting_assert('Registered address is permitted',v->>'deliver'='true');
    PERFORM public.meeting_register_invitation_notice(h,m2,i_registered,stamp||'-c@example.invalid',repeat('X',100));
    PERFORM pg_temp.meeting_assert('Email invite creates registered pending participant',EXISTS(SELECT 1 FROM public.meeting_participants WHERE meeting_id=m2 AND user_id=c AND participant_status='invited'));
    PERFORM pg_temp.meeting_assert('Email invite creates registered in-app notification',1=(SELECT count(*) FROM public.in_app_notifications WHERE recipient_user_id=c AND event_type='meeting_invitation'));
    PERFORM pg_temp.meeting_assert('No duplicate ordinary email for registered email invite',NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND recipient_user_id=c AND event_type='meeting_invitation'));
    PERFORM pg_temp.meeting_assert('Recipient-bound registered email queued',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE invitation_id=i_registered AND event_type='email_invitation'));
    v:=public.meeting_create_invitation_link(h,m2,'email',t2,ext_email,repeat('b',64));
    i_external:=(v->>'invitationId')::UUID;
    PERFORM pg_temp.meeting_assert('Unknown email permitted',v->>'deliver'='true');
    PERFORM public.meeting_register_invitation_notice(h,m2,i_external,ext_email,repeat('Y',100));
    PERFORM pg_temp.meeting_assert('Unknown address has encrypted payload only',EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=i_external AND registered_user_id IS NULL AND encrypted_payload=repeat('Y',100)));
    PERFORM pg_temp.meeting_assert('Unknown email does not create account or participant',1=(SELECT count(*) FROM public.meeting_participants WHERE meeting_id=m2) AND NOT EXISTS(SELECT 1 FROM public.users WHERE email=ext_email));
    v:=public.meeting_create_invitation_link(h,m2,'email',t3,stamp||'-o@example.invalid',repeat('c',64));
    PERFORM pg_temp.meeting_assert('Connection-only account privacy still suppresses email',v->>'deliver'='false');
    PERFORM pg_temp.meeting_assert('Suppressed invite has same expiry',v->>'expiresAt'=(SELECT ends_at::TEXT FROM public.meeting_meetings WHERE meeting_id=m2) OR (v->>'expiresAt')::TIMESTAMPTZ=(SELECT ends_at FROM public.meeting_meetings WHERE meeting_id=m2));
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('No external reminder before invitation delivery',NOT EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND event_type='email_reminder_15'));
    -- Restrict claim selection to our fixture job. No provider calls are made.
    UPDATE public.meeting_notification_jobs j SET next_attempt_at=n+interval '1 day' WHERE j.scope=fixture_scope;
    UPDATE public.meeting_notification_jobs SET next_attempt_at=n WHERE invitation_id=i_external AND event_type='email_invitation';
    v:=public.meeting_claim_notice();
    job:=(v->'job'->>'jobId')::UUID;
    lease:=(v->'job'->>'leaseId')::UUID;
    PERFORM pg_temp.meeting_assert('Worker claims only due email job',v->'job'->>'invitationId'=i_external::TEXT);
    z:=public.meeting_authorize_notice(job,lease,ext_email,t2);
    PERFORM pg_temp.meeting_assert('Unknown recipient authorized with scheduled time',z->>'deliver'='true' AND z->>'email'=ext_email AND (z->>'startsAt')::TIMESTAMPTZ=(SELECT starts_at FROM public.meeting_meetings WHERE meeting_id=m2));
    PERFORM pg_temp.meeting_assert('Wrong token digest cannot authorize email',public.meeting_authorize_notice(job,lease,ext_email,t1)->>'deliver'='false');
    PERFORM pg_temp.meeting_assert('Wrong lease cannot authorize email',public.meeting_authorize_notice(job,gen_random_uuid(),ext_email,t2)->>'deliver'='false');
    PERFORM pg_temp.meeting_assert('Delivery completion marks job sent',public.meeting_finish_notice(job,lease,'sent')->>'updated'='true');
    PERFORM pg_temp.meeting_assert('Old lease cannot complete job twice',public.meeting_finish_notice(job,lease,'sent')->>'updated'='false');
    -- Mark the registered fixture email accepted by the simulated provider.
    UPDATE public.meeting_notification_jobs SET status='sent',completed_at=n WHERE invitation_id=i_registered AND event_type='email_invitation';
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('One external reminder and one registered pending-email reminder queued',2=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND event_type='email_reminder_15'));
    PERFORM pg_temp.meeting_assert('Registered pending invitee gets 15-minute in-app reminder',1=(SELECT count(*) FROM public.in_app_notifications WHERE recipient_user_id=c AND event_type='meeting_reminder_15'));
    PERFORM pg_temp.meeting_assert('Host gets 15-minute email and in-app reminder',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND recipient_user_id=h AND event_type='meeting_reminder_15') AND EXISTS(SELECT 1 FROM public.in_app_notifications WHERE recipient_user_id=h AND event_type='meeting_reminder_15'));
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('Repeated discovery does not duplicate external reminders',2=(SELECT count(*) FROM public.meeting_notification_jobs WHERE meeting_id=m2 AND event_type='email_reminder_15'));
    SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=i_registered AND event_type='email_reminder_15';
    lease:=gen_random_uuid();
    UPDATE public.meeting_notification_jobs SET status='leased',lease_id=lease,lease_until=clock_timestamp()+interval '2 minutes',attempts=1 WHERE job_id=job;
    INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(h,c);
    PERFORM pg_temp.meeting_assert('Blocked recipient cannot receive queued reminder',public.meeting_authorize_notice(job,lease,stamp||'-c@example.invalid',t1)->>'deliver'='false');
    DELETE FROM public.user_blocks WHERE blocker_id=h AND blocked_id=c;
    PERFORM pg_temp.meeting_assert('Eligible pending recipient can receive reminder',public.meeting_authorize_notice(job,lease,stamp||'-c@example.invalid',t1)->>'deliver'='true');
    PERFORM public.meeting_finish_notice(job,lease,'retry');
    PERFORM pg_temp.meeting_assert('Transient failure schedules bounded retry',EXISTS(SELECT 1 FROM public.meeting_notification_jobs WHERE job_id=job AND status='pending' AND attempts=1 AND next_attempt_at>clock_timestamp()));
    PERFORM public.meeting_stop_email_invitation(t2);
    PERFORM pg_temp.meeting_assert('Public stop revokes only the selected email link',EXISTS(SELECT 1 FROM public.meeting_invitation_links WHERE invitation_id=i_external AND revoked_at IS NOT NULL) AND EXISTS(SELECT 1 FROM public.meeting_invitation_links WHERE invitation_id=i_registered AND revoked_at IS NULL));
    SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=i_external AND event_type='email_reminder_15';
    lease:=gen_random_uuid();
    UPDATE public.meeting_notification_jobs SET status='leased',lease_id=lease,lease_until=clock_timestamp()+interval '2 minutes',attempts=1 WHERE job_id=job;
    PERFORM pg_temp.meeting_assert('Stopped email reminder cannot be delivered',public.meeting_authorize_notice(job,lease,ext_email,t2)->>'deliver'='false');
    PERFORM public.meeting_discover_notices();
    PERFORM pg_temp.meeting_assert('Stopped encrypted payload removed',NOT EXISTS(SELECT 1 FROM public.meeting_notification_email_payloads WHERE invitation_id=i_external));
    v:=public.meeting_create_invitation_link(h,m2,'share',t4,NULL,NULL);
    i_share:=(v->>'invitationId')::UUID;
    PERFORM public.meeting_stop_email_invitation(t4);
    PERFORM pg_temp.meeting_assert('Email stop cannot revoke shared meeting link',EXISTS(SELECT 1 FROM public.meeting_invitation_links WHERE invitation_id=i_share AND revoked_at IS NULL));
    v:=public.meeting_create(h,'Future fixture','','scheduled','group',n+interval '10 days',30,5);
    m3:=(v->>'meetingId')::UUID;
    v:=public.meeting_create_invitation_link(h,m3,'email',t5,stamp||'-future@example.invalid',repeat('d',64));
    PERFORM pg_temp.meeting_assert('Email link stays valid until a meeting more than seven days away ends',(v->>'expiresAt')::TIMESTAMPTZ=(SELECT ends_at FROM public.meeting_meetings WHERE meeting_id=m3));
    PERFORM public.meeting_cancel(h,m2);
    SELECT job_id INTO job FROM public.meeting_notification_jobs WHERE invitation_id=i_registered AND event_type='email_reminder_15';
    lease:=gen_random_uuid();
    UPDATE public.meeting_notification_jobs SET status='leased',lease_id=lease,lease_until=clock_timestamp()+interval '2 minutes' WHERE job_id=job;
    PERFORM pg_temp.meeting_assert('Cancelled meeting blocks queued reminders',public.meeting_authorize_notice(job,lease,stamp||'-c@example.invalid',t1)->>'deliver'='false');
    v:=public.meeting_create(o,'Live fixture','','instant','group',NULL,30,5);
    m4:=(v->>'meetingId')::UUID;
    PERFORM public.meeting_room_action(o,m4,'start');
    v:=public.meeting_create_invitation_link(o,m4,'email',t6,stamp||'-c@example.invalid',repeat('e',64));
    PERFORM public.meeting_register_invitation_notice(o,m4,(v->>'invitationId')::UUID,stamp||'-c@example.invalid',repeat('Z',100));
    PERFORM public.meeting_respond(c,m4,'accept');
    PERFORM pg_temp.meeting_assert('Registered in-app invite can be accepted while live',public.meeting_room_can_join(c,m4));
    PERFORM set_config('tulinkup.meeting_notification_scope',fixture_scope||'-other',true);
    PERFORM pg_temp.meeting_assert('Worker cannot claim another environment email job',public.meeting_claim_notice()->'job'='null'::JSONB);
    PERFORM set_config('tulinkup.meeting_notification_scope',fixture_scope,true);
    FOREACH sig IN ARRAY ARRAY[
      'public.meeting_register_invitation_notice(bigint,uuid,uuid,text,text)',
      'public.meeting_discover_notices()','public.meeting_claim_notice()',
      'public.meeting_authorize_notice(uuid,uuid,text,text)','public.meeting_finish_notice(uuid,uuid,text)',
      'public.meeting_stop_email_invitation(text)'
    ] LOOP
      FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
        PERFORM pg_temp.meeting_assert('RPC permission: '||sig||' / '||r,has_function_privilege(r,sig,'EXECUTE')=(r='tulinkup_backend'));
      END LOOP;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
      PERFORM pg_temp.meeting_assert('No direct job access: '||r,NOT has_table_privilege(r,'public.meeting_notification_jobs','SELECT,INSERT,UPDATE,DELETE'));
      PERFORM pg_temp.meeting_assert('No direct encrypted payload access: '||r,NOT has_table_privilege(r,'public.meeting_notification_email_payloads','SELECT,INSERT,UPDATE,DELETE'));
      PERFORM pg_temp.meeting_assert('No direct scope access: '||r,NOT has_table_privilege(r,'public.meeting_notification_scopes','SELECT,INSERT,UPDATE,DELETE'));
    END LOOP;
    PERFORM pg_temp.meeting_assert('RLS enabled for all notification tables',3=(SELECT count(*) FROM pg_catalog.pg_class WHERE oid IN ('public.meeting_notification_jobs'::regclass,'public.meeting_notification_email_payloads'::regclass,'public.meeting_notification_scopes'::regclass) AND relrowsecurity));
END;
$$;
SELECT test_name,result,detail,count(*) OVER() total_tests,count(*) FILTER(WHERE result='PASS') OVER() total_passed
FROM pg_temp.meeting_093_results ORDER BY n;

ROLLBACK;

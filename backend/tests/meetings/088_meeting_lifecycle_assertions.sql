BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE meeting_088_results(
 n INTEGER GENERATED ALWAYS AS IDENTITY,test_name TEXT,result TEXT,detail TEXT
) ON COMMIT DROP;
CREATE FUNCTION pg_temp.meeting_088_assert(p_name TEXT,p_ok BOOLEAN,p_detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO pg_temp.meeting_088_results(test_name,result,detail)
 VALUES(p_name,CASE WHEN p_ok IS TRUE THEN 'PASS' ELSE 'FAIL' END,p_detail);
END;
$$;
CREATE FUNCTION pg_temp.meeting_088_expect(p_name TEXT,p_sql TEXT,p_code TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_code TEXT; v_message TEXT;
BEGIN
 BEGIN
   EXECUTE p_sql;
   RAISE EXCEPTION 'Expected error' USING ERRCODE='P0999';
 EXCEPTION WHEN OTHERS THEN
   GET STACKED DIAGNOSTICS v_code=RETURNED_SQLSTATE,v_message=MESSAGE_TEXT;
 END;
 PERFORM pg_temp.meeting_088_assert(p_name,v_code=p_code,v_code||': '||v_message);
END;
$$;

DO $$
DECLARE
 h BIGINT:=880000000000+floor(random()*10000000)::BIGINT;
 b BIGINT:=h+1; o BIGINT:=h+2; t BIGINT:=h+3; u BIGINT:=h+4;
 suffix TEXT:=replace(gen_random_uuid()::TEXT,'-','');
 test_scope TEXT:='https://meeting-test-'||suffix||'.example.invalid';
 slug TEXT:='meeting-'||suffix;
 m UUID; a UUID; late UUID; expired UUID; suspended UUID; v JSONB;
 start_at TIMESTAMPTZ:=clock_timestamp()+INTERVAL '2 minutes';
 d DATE:=(clock_timestamp() AT TIME ZONE 'UTC')::DATE+7;
 slot TIMESTAMPTZ;
BEGIN
 INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at)
 OVERRIDING SYSTEM VALUE
 VALUES(h,'Fixture host',suffix||'-h@example.invalid','fixture','student','active',now()),
       (b,'Fixture attendee',suffix||'-b@example.invalid','fixture','tutor','active',now()),
       (o,'Fixture invitee',suffix||'-o@example.invalid','fixture','student','active',now()),
       (t,'Fixture outsider',suffix||'-t@example.invalid','fixture','student','active',now()),
       (u,'Fixture unverified',suffix||'-u@example.invalid','fixture','student','active',NULL);
 PERFORM set_config('tulinkup.meeting_notification_scope',test_scope,TRUE);
 PERFORM public.meeting_set_preferences(b,FALSE,'everyone','UTC');
 PERFORM public.meeting_set_preferences(o,FALSE,'everyone','UTC');
 v:=public.meeting_create(h,'Fixture group','','scheduled','group',start_at,30,3);
 m:=(v->>'meetingId')::UUID;
 PERFORM public.meeting_invite(h,m,b);
 PERFORM public.meeting_invite(h,m,o);
 PERFORM public.meeting_invite(h,m,o);
 PERFORM pg_temp.meeting_088_assert('Invitation notifications are not duplicated',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.event_type='meeting_invitation')=2);
 PERFORM public.meeting_respond(b,m,'accept');
 PERFORM public.meeting_respond(b,m,'accept');
 PERFORM pg_temp.meeting_088_assert('Acceptance notification goes only once to host',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.recipient_user_id=h AND n.event_type='meeting_invitation_accepted')=1);
 v:=public.meeting_room_action(h,m,'status');
 PERFORM pg_temp.meeting_088_assert('Host can start inside early window',(v->>'canStart')::BOOLEAN AND NOT (v->>'canJoin')::BOOLEAN);
 PERFORM pg_temp.meeting_088_assert('Scheduled room authorizes nobody',NOT public.meeting_room_authorized(h,m));
 PERFORM pg_temp.meeting_088_expect('Accepted guest cannot start',format('SELECT public.meeting_room_action(%L,%L,''start'')',b,m),'42501');
 PERFORM pg_temp.meeting_088_expect('Outsider cannot see room',format('SELECT public.meeting_room_action(%L,%L,''status'')',t,m),'P0404');
 PERFORM pg_temp.meeting_088_expect('Unverified actor denied',format('SELECT public.meeting_room_action(%L,%L,''status'')',u,m),'42501');

 v:=public.meeting_room_action(h,m,'start');
 PERFORM pg_temp.meeting_088_assert('Start marks room live and records timestamp',v->>'status'='live' AND v->>'startedAt' IS NOT NULL);
 PERFORM pg_temp.meeting_088_assert('Host can join live room',public.meeting_room_authorized(h,m));
 PERFORM pg_temp.meeting_088_assert('Accepted participant can join',public.meeting_room_authorized(b,m));
 PERFORM pg_temp.meeting_088_assert('Pending invitation cannot join',NOT public.meeting_room_authorized(o,m));
 PERFORM pg_temp.meeting_088_expect('Pending invitation join rejected',format('SELECT public.meeting_room_action(%L,%L,''join'')',o,m),'P0409');
 PERFORM pg_temp.meeting_088_expect('Guest cannot end room',format('SELECT public.meeting_room_action(%L,%L,''end'')',b,m),'42501');
 v:=public.meeting_room_action(h,m,'start');
 PERFORM pg_temp.meeting_088_assert('Repeated start is idempotent',(SELECT count(*) FROM public.meeting_audit_events WHERE meeting_id=m AND event_type='meeting_started')=1);
 PERFORM pg_temp.meeting_088_assert('Started notifications sent once to both invitees',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.event_type='meeting_started')=2);
 PERFORM pg_temp.meeting_088_assert('Provider authorization denies outsider',NOT public.meeting_room_authorized(t,m));

 INSERT INTO public.user_blocks(blocker_id,blocked_id)VALUES(h,b);
 PERFORM pg_temp.meeting_088_assert('Blocked attendee immediately loses token authorization',NOT public.meeting_room_authorized(b,m));
 v:=public.meeting_room_reconcile(m,TRUE,FALSE);
 PERFORM pg_temp.meeting_088_assert('Reconciliation allows only eligible host',
   NOT(v->>'shouldClose')::BOOLEAN AND v->'allowedIds'=jsonb_build_array(h::TEXT));
 DELETE FROM public.user_blocks WHERE blocker_id=h AND blocked_id=b;
 PERFORM pg_temp.meeting_088_assert('Unblock restores accepted access',public.meeting_room_authorized(b,m));

 v:=public.meeting_room_action(h,m,'end');
 PERFORM pg_temp.meeting_088_assert('Host end enters durable ending state',v->>'status'='ending');
 PERFORM pg_temp.meeting_088_assert('Ending denies further joins',NOT public.meeting_room_authorized(h,m) AND NOT public.meeting_room_authorized(b,m));
 v:=public.meeting_room_reconcile(m,TRUE,FALSE);
 PERFORM pg_temp.meeting_088_assert('Prepare requests deletion without claiming completed',v->>'status'='ending' AND (v->>'shouldClose')::BOOLEAN);
 v:=public.meeting_room_reconcile(m,TRUE,TRUE);
 PERFORM pg_temp.meeting_088_assert('Verified finish completes meeting',v->>'status'='completed');
 PERFORM pg_temp.meeting_088_assert('Completion timestamp recorded',(SELECT ended_at IS NOT NULL FROM public.meeting_meetings WHERE meeting_id=m));
 PERFORM public.meeting_room_reconcile(m,TRUE,TRUE);
 PERFORM pg_temp.meeting_088_assert('Repeated completion does not duplicate audit',(SELECT count(*) FROM public.meeting_audit_events WHERE meeting_id=m AND event_type='meeting_completed')=1);

 v:=public.meeting_create(h,'Future room','','scheduled','one_on_one',clock_timestamp()+interval '1 hour',30,2);
 late:=(v->>'meetingId')::UUID;
 PERFORM pg_temp.meeting_088_expect('Host cannot start too early',format('SELECT public.meeting_room_action(%L,%L,''start'')',h,late),'P0409');
 INSERT INTO public.meeting_meetings(host_id,title,meeting_type,meeting_mode,status,starts_at,ends_at,max_participants)
 VALUES(h,'Elapsed fixture','scheduled','one_on_one','scheduled',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour',2)
 RETURNING meeting_id INTO expired;
 PERFORM pg_temp.meeting_088_assert('Elapsed scheduled meeting is cleanup candidate',EXISTS(SELECT 1 FROM public.meeting_room_cleanup_candidates() c WHERE c.meeting_id=expired));
 v:=public.meeting_room_reconcile(expired,TRUE,FALSE);
 PERFORM pg_temp.meeting_088_assert('Missed meeting expires and requests room close',v->>'status'='expired' AND (v->>'shouldClose')::BOOLEAN);

 v:=public.meeting_create(t,'Suspension fixture','','instant','one_on_one',NULL,30,2);
 suspended:=(v->>'meetingId')::UUID;
 PERFORM public.meeting_room_action(t,suspended,'start');
 UPDATE public.users SET account_status='suspended' WHERE id=t;
 PERFORM pg_temp.meeting_088_assert('Suspended host denied join',NOT public.meeting_room_authorized(t,suspended));
 v:=public.meeting_room_reconcile(suspended,TRUE,FALSE);
 PERFORM pg_temp.meeting_088_assert('Suspended host room is closed',v->>'status'='ending' AND (v->>'shouldClose')::BOOLEAN);
 PERFORM public.meeting_room_reconcile(suspended,TRUE,TRUE);

 -- Appointment notifications are emitted in the same transaction as the
 -- reservation and only to the counterpart, not the initiating actor.
 slot:=(d+time '09:00') AT TIME ZONE 'UTC';
 PERFORM public.meeting_set_preferences(h,TRUE,'nobody','UTC');
 PERFORM public.meeting_set_booking_link(h,slug,'Fixture appointment','',TRUE);
 PERFORM public.meeting_set_availability(h,NULL,extract(isodow FROM d)::INTEGER,time '09:00',time '12:00',TRUE);
 v:=public.meeting_book_appointment(b,slug,h,slot,30);
 a:=(v->>'meetingId')::UUID;
 PERFORM pg_temp.meeting_088_assert('Appointment booking notifies host',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.recipient_user_id=h AND n.event_type='meeting_appointment_booked')=1);
 PERFORM public.meeting_reschedule_appointment(b,a,slot+interval '1 hour',30);
 PERFORM pg_temp.meeting_088_assert('Reschedule notifies counterpart',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.recipient_user_id=h AND n.event_type='meeting_changed')=1);
 PERFORM public.meeting_cancel_appointment(h,a);
 PERFORM public.meeting_cancel_appointment(h,a);
 PERFORM pg_temp.meeting_088_assert('Idempotent cancel notifies counterpart only once',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.recipient_user_id=b AND n.event_type='meeting_cancelled')=1);
 PERFORM pg_temp.meeting_088_assert('No outsider receives notifications',
   NOT EXISTS(SELECT 1 FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.recipient_user_id=t));

 PERFORM set_config('tulinkup.meeting_notification_scope','',TRUE);
 PERFORM public.meeting_cancel(h,late);
 PERFORM pg_temp.meeting_088_assert('No notification outside configured server scope',
   (SELECT count(*) FROM public.in_app_notifications n WHERE n.scope=test_scope AND n.event_type='meeting_cancelled')=1);
END;
$$;

INSERT INTO pg_temp.meeting_088_results(test_name,result)
SELECT 'RPC permission: '||p.proname||' / '||r.rolname,
       CASE WHEN has_function_privilege(r.rolname,p.oid,'EXECUTE')=(r.rolname='tulinkup_backend') THEN 'PASS' ELSE 'FAIL' END
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN pg_roles r
WHERE n.nspname='public' AND p.proname IN('meeting_room_authorized','meeting_room_action','meeting_room_cleanup_candidates','meeting_room_reconcile')
 AND r.rolname IN('anon','authenticated','service_role','tulinkup_backend');

INSERT INTO pg_temp.meeting_088_results(test_name,result)
SELECT 'Private permissions: '||p.proname,
       CASE WHEN NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN('anon','authenticated','service_role','tulinkup_backend')
         AND has_function_privilege(r.rolname,p.oid,'EXECUTE')) THEN 'PASS' ELSE 'FAIL' END
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN('meeting_notify','meeting_notify_participant','meeting_notify_change','meeting_room_can_join');

SELECT test_name,result,detail,count(*) OVER() total_tests,count(*) FILTER(WHERE result='PASS') OVER() total_passed
FROM pg_temp.meeting_088_results ORDER BY n;
ROLLBACK;

-- Run against staging AFTER 092. All synthetic records are rolled back.
-- No existing records are edited or deleted. Identity counters may advance.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE meeting_092_results (
    n INTEGER GENERATED ALWAYS AS IDENTITY,
    test_name TEXT NOT NULL,
    result TEXT NOT NULL,
    detail TEXT
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.meeting_assert(p_name TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO pg_temp.meeting_092_results(test_name, result, detail)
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
    h BIGINT := 920000000000 + floor(random()*10000000)::BIGINT;
    b BIGINT := h+1; o BIGINT := h+2; c BIGINT := h+3; u BIGINT := h+4;
    stamp TEXT := replace(gen_random_uuid()::TEXT,'-','');
    s TIMESTAMPTZ := date_trunc('hour',clock_timestamp())+interval '2 days';
    scope TEXT := 'https://fixture-'||stamp||'.example.invalid';
    m UUID; m2 UUID; live_m UUID; appt UUID;
    v JSONB; i UUID; i2 UUID; ei UUID; r TEXT; sig TEXT;
    t1 TEXT := repeat('1',64); t2 TEXT := repeat('2',64);
    t3 TEXT := repeat('3',64); t4 TEXT := repeat('4',64);
    t5 TEXT := repeat('5',64); t6 TEXT := repeat('6',64); t7 TEXT;
    e1 TEXT := repeat('a',64); e2 TEXT := repeat('b',64);
BEGIN
    PERFORM set_config('tulinkup.meeting_notification_scope',scope,true);
    INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at)
    OVERRIDING SYSTEM VALUE VALUES
    (h,'Synthetic host',stamp||'-h@example.invalid','fixture-not-a-password','student','active',now()),
    (b,'Synthetic guest',stamp||'-b@example.invalid','fixture-not-a-password','student','active',now()),
    (o,'Synthetic other',stamp||'-o@example.invalid','fixture-not-a-password','tutor','active',now()),
    (c,'Synthetic third',stamp||'-c@example.invalid','fixture-not-a-password','student','active',now()),
    (u,'Synthetic unverified',stamp||'-u@example.invalid','fixture-not-a-password','student','active',NULL);
    -- Use unique fixture digests, never real invitation tokens.
    t1:=encode(sha256(convert_to(stamp||'1','UTF8')),'hex');
    t2:=encode(sha256(convert_to(stamp||'2','UTF8')),'hex');
    t3:=encode(sha256(convert_to(stamp||'3','UTF8')),'hex');
    t4:=encode(sha256(convert_to(stamp||'4','UTF8')),'hex');
    t5:=encode(sha256(convert_to(stamp||'5','UTF8')),'hex');
    t6:=encode(sha256(convert_to(stamp||'6','UTF8')),'hex');
    t7:=encode(sha256(convert_to(stamp||'7','UTF8')),'hex');
    PERFORM public.meeting_set_preferences(b,FALSE,'everyone','UTC');
    v:=public.meeting_create(h,'Fixture meeting','','scheduled','group',s,30,3);
    m:=(v->>'meetingId')::UUID;
    v:=public.meeting_create_invitation_link(h,m,'share',t1,NULL,NULL);
    i:=(v->>'invitationId')::UUID;
    PERFORM pg_temp.meeting_assert('Host creates share link',i IS NOT NULL AND NOT (v ? 'token_digest'));
    PERFORM pg_temp.meeting_expect_error('Outsider cannot create link',format('SELECT public.meeting_create_invitation_link(%L,%L,%L,%L,NULL,NULL)',o,m,'share',t2),'P0404');
    PERFORM pg_temp.meeting_expect_error('Outsider cannot list links',format('SELECT public.meeting_list_invitation_links(%L,%L)',o,m),'P0404');
    PERFORM pg_temp.meeting_expect_error('Outsider cannot revoke link',format('SELECT public.meeting_revoke_invitation_link(%L,%L,%L)',o,m,i),'P0404');
    PERFORM pg_temp.meeting_expect_error('Unverified user cannot redeem',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',u,t1),'42501');
    PERFORM set_config('tulinkup.meeting_notification_scope',scope||'-wrong',true);
    PERFORM pg_temp.meeting_expect_error('Other environment cannot redeem',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',b,t1),'P0404');
    PERFORM set_config('tulinkup.meeting_notification_scope',scope,true);
    v:=public.meeting_create_invitation_link(h,m,'share',t2,NULL,NULL);
    i2:=(v->>'invitationId')::UUID;
    PERFORM pg_temp.meeting_expect_error('Replacement invalidates old link',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',b,t1),'P0404');
    v:=public.meeting_create_invitation_link(h,m,'email',t3,stamp||'-b@example.invalid',e1);
    ei:=(v->>'invitationId')::UUID;
    PERFORM pg_temp.meeting_assert('Eligible existing recipient gets email',v->>'deliver'='true');
    v:=public.meeting_create_invitation_link(h,m,'email',t4,stamp||'-o@example.invalid',e2);
    PERFORM pg_temp.meeting_assert('Existing connection-only privacy suppresses email',v->>'deliver'='false');
    v:=public.meeting_create_invitation_link(h,m,'email',t5,stamp||'-new@example.invalid',repeat('c',64));
    PERFORM pg_temp.meeting_assert('Unknown email can receive signup invitation',v->>'deliver'='true');
    v:=public.meeting_list_invitation_links(h,m);
    PERFORM pg_temp.meeting_assert('Host roster excludes secrets',jsonb_array_length(v->'invitations')=5 AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(v->'invitations') AS x(item)
       WHERE item ?| ARRAY['token_digest','tokenDigest','recipientDigest','email','recipient_digest','deliver']));
    PERFORM pg_temp.meeting_expect_error('Email link cannot be redeemed by other address',format('SELECT public.meeting_redeem_invitation_link(%L,%L,%L)',o,t3,e2),'P0404');
    v:=public.meeting_redeem_invitation_link(b,t3,e1);
    PERFORM pg_temp.meeting_assert('Email link accepts intended verified recipient',v->>'meetingId'=m::TEXT AND EXISTS
          (SELECT 1 FROM public.meeting_participants WHERE meeting_id=m AND user_id=b AND participant_status='accepted'));
    PERFORM public.meeting_redeem_invitation_link(b,t3,e1);
    PERFORM pg_temp.meeting_assert('Email acceptance idempotent',1=(SELECT count(*) FROM public.meeting_audit_events WHERE meeting_id=m AND actor_id=b AND event_type='participant_accepted'));
    PERFORM pg_temp.meeting_expect_error('Email invitation cannot be reused by another account',format('SELECT public.meeting_redeem_invitation_link(%L,%L,%L)',o,t3,e1),'P0404');
    INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(h,o);
    PERFORM pg_temp.meeting_expect_error('Blocked user cannot redeem share link',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',o,t2),'P0404');
    DELETE FROM public.user_blocks WHERE blocker_id=h AND blocked_id=o;
    v:=public.meeting_redeem_invitation_link(o,t2,NULL);
    PERFORM pg_temp.meeting_assert('Share link works for non-tutor-approved account',v->>'meetingId'=m::TEXT);
    PERFORM pg_temp.meeting_expect_error('Meeting capacity enforced on redemption',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',c,t2),'P0409');
    PERFORM public.meeting_remove_participant(h,m,o);
    PERFORM pg_temp.meeting_expect_error('Removed participant cannot rejoin',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',o,t2),'P0409');
    PERFORM public.meeting_revoke_invitation_link(h,m,i2);
    PERFORM pg_temp.meeting_expect_error('Revoked link cannot be redeemed',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',c,t2),'P0404');
    PERFORM pg_temp.meeting_assert('Revocation leaves accepted participant intact',public.meeting_can_access(b,m));
    UPDATE public.meeting_invitation_links SET created_at=clock_timestamp()-interval '2 hours',
      expires_at=clock_timestamp()-interval '1 hour' WHERE token_digest=t5;
    PERFORM pg_temp.meeting_expect_error('Expired link cannot be redeemed',format('SELECT public.meeting_redeem_invitation_link(%L,%L,%L)',c,t5,repeat('c',64)),'P0404');
    v:=public.meeting_create(c,'Conflicting fixture','','scheduled','group',s,30,3);
    m2:=(v->>'meetingId')::UUID;
    PERFORM public.meeting_create_invitation_link(c,m2,'share',t7,NULL,NULL);
    PERFORM pg_temp.meeting_expect_error('Existing meeting conflict blocks link acceptance',format('SELECT public.meeting_redeem_invitation_link(%L,%L,NULL)',b,t7),'P0409');
    PERFORM pg_temp.meeting_assert('Failed redemption does not add participant',NOT EXISTS(SELECT 1 FROM public.meeting_participants WHERE meeting_id=m2 AND user_id=b));
    PERFORM public.meeting_invitation_limit(scope,'fixture-rate',date_trunc('hour',clock_timestamp()),1);
    PERFORM pg_temp.meeting_expect_error('Persistent rate bucket rejects excess requests',format('SELECT public.meeting_invitation_limit(%L,%L,%L,1)',scope,'fixture-rate',date_trunc('hour',clock_timestamp())),'P0429');
    PERFORM pg_temp.meeting_assert('RLS enabled on both invitation tables',2=(SELECT count(*) FROM pg_catalog.pg_class WHERE oid IN ('public.meeting_invitation_links'::regclass,'public.meeting_invitation_limits'::regclass) AND relrowsecurity));
    -- An appointment is a fixed pair, not a shareable meeting.
    PERFORM public.meeting_set_preferences(h,TRUE,'everyone','UTC');
    PERFORM public.meeting_set_booking_link(h,'fixture-'||stamp,'Fixture appointment','',TRUE);
    PERFORM public.meeting_set_availability(h,NULL,extract(isodow FROM ((s+interval '1 day') AT TIME ZONE 'UTC'))::INTEGER,TIME '09:00',TIME '12:00',TRUE);
    v:=public.meeting_book_appointment(c,'fixture-'||stamp,h,((((s+interval '1 day') AT TIME ZONE 'UTC')::DATE+TIME '09:00') AT TIME ZONE 'UTC'),30);
    appt:=(v->>'meetingId')::UUID;
    PERFORM pg_temp.meeting_expect_error('Appointments reject invitation links',format('SELECT public.meeting_create_invitation_link(%L,%L,%L,%L,NULL,NULL)',h,appt,'share',t6),'P0409');
    v:=public.meeting_create(h,'Instant fixture','','instant','group',NULL,30,3);
    live_m:=(v->>'meetingId')::UUID;
    PERFORM public.meeting_room_action(h,live_m,'start');
    v:=public.meeting_create_invitation_link(h,live_m,'share',t6,NULL,NULL);
    PERFORM pg_temp.meeting_assert('Live meeting supports shared invitations',(v->>'invitationId') IS NOT NULL);
    PERFORM public.meeting_redeem_invitation_link(c,t6,NULL);
    PERFORM pg_temp.meeting_assert('Accepted live guest has room authorization',public.meeting_room_can_join(c,live_m));
    PERFORM pg_temp.meeting_assert('Address RPC returns own verified email',public.meeting_invitation_actor_address(b)->>'email'=stamp||'-b@example.invalid');
    FOR sig IN SELECT unnest(ARRAY[
       'public.meeting_invitation_actor_address(bigint)',
       'public.meeting_create_invitation_link(bigint,uuid,text,text,text,text)',
       'public.meeting_list_invitation_links(bigint,uuid)',
       'public.meeting_revoke_invitation_link(bigint,uuid,uuid)',
       'public.meeting_redeem_invitation_link(bigint,text,text)'
    ]) LOOP
        FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
            PERFORM pg_temp.meeting_assert('RPC permission: '||sig||' / '||r,has_function_privilege(r,sig,'EXECUTE')=(r='tulinkup_backend'));
        END LOOP;
    END LOOP;
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
        PERFORM pg_temp.meeting_assert('No direct invitation table access: '||r,NOT has_table_privilege(r,'public.meeting_invitation_links','SELECT,INSERT,UPDATE,DELETE') AND NOT has_any_column_privilege(r,'public.meeting_invitation_links','SELECT,INSERT,UPDATE'));
        PERFORM pg_temp.meeting_assert('No direct rate table access: '||r,NOT has_table_privilege(r,'public.meeting_invitation_limits','SELECT,INSERT,UPDATE,DELETE'));
        PERFORM pg_temp.meeting_assert('Private rate helper restricted: '||r,NOT has_function_privilege(r,'public.meeting_invitation_limit(text,text,timestamptz,integer)','EXECUTE'));
    END LOOP;
END;
$$;
SELECT test_name,result,detail,count(*) OVER() total_tests,count(*) FILTER(WHERE result='PASS') OVER() total_passed
FROM pg_temp.meeting_092_results ORDER BY n;

ROLLBACK;

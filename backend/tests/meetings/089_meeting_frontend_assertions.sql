-- Run against staging AFTER 089. All synthetic records are rolled back.
-- No existing records are edited or deleted. Identity counters may advance.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE meeting_089_results (
    n INTEGER GENERATED ALWAYS AS IDENTITY,
    test_name TEXT NOT NULL,
    result TEXT NOT NULL,
    detail TEXT
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.meeting_assert(p_name TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO pg_temp.meeting_089_results(test_name, result, detail)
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
    h BIGINT := 890000000000 + floor(random()*10000000)::BIGINT;
    b BIGINT := h+1;
    o BIGINT := h+2;
    stamp TEXT := replace(gen_random_uuid()::TEXT,'-','');
    slug TEXT := 'meeting-test-'||stamp;
    d DATE := (clock_timestamp() AT TIME ZONE 'UTC')::DATE+7;
    s TIMESTAMPTZ;
    a UUID;
    other_meeting UUID;
    v JSONB;
    r TEXT;
    signature TEXT;
BEGIN
    s := (d + TIME '09:00') AT TIME ZONE 'UTC';
    INSERT INTO public.users(id,full_name,email,password_hash,role,account_status,email_verified_at)
    OVERRIDING SYSTEM VALUE VALUES
    (h,'Synthetic host',stamp||'-h@example.invalid','fixture-not-a-password','student','active',now()),
    (b,'Synthetic guest',stamp||'-b@example.invalid','fixture-not-a-password','student','active',now()),
    (o,'Synthetic outsider',stamp||'-o@example.invalid','fixture-not-a-password','student','active',now());
    PERFORM public.meeting_set_preferences(h,TRUE,'everyone','UTC');
    PERFORM public.meeting_set_preferences(b,FALSE,'everyone','UTC');
    PERFORM public.meeting_set_booking_link(h,slug,'Free appointment','',TRUE);
    PERFORM public.meeting_set_availability(h,NULL,extract(isodow FROM d)::INTEGER,TIME '09:00',TIME '12:00',TRUE);
    v := public.meeting_get_host_booking_page(b,h);
    PERFORM pg_temp.meeting_assert('Community profile resolves opt-in booking page',v->'bookingPage'->>'hostId'=h::TEXT AND v->'bookingPage'->>'slug'=slug);
    PERFORM pg_temp.meeting_assert('Booking page exposes no email or password',NOT (v->'bookingPage' ? 'email' OR v->'bookingPage' ? 'password_hash'));
    PERFORM pg_temp.meeting_expect_error('Missing link is private',format('SELECT public.meeting_get_host_booking_page(%L,%L)',b,o),'P0404');
    v := public.meeting_book_appointment(b,slug,h,s,30);
    a := (v->>'meetingId')::UUID;
    PERFORM pg_temp.meeting_assert('Guest sees host display name and accepted status',v->>'hostName'='Synthetic host' AND v->>'participantStatus'='accepted');
    v := public.meeting_get(h,a);
    PERFORM pg_temp.meeting_assert('Host marker returned',v->>'participantStatus'='host');
    PERFORM pg_temp.meeting_assert('Reschedule slots include existing booking for host',EXISTS (SELECT 1 FROM jsonb_array_elements(public.meeting_list_reschedule_slots(h,a,d,30)->'slots') x(slot) WHERE (slot->>'startsAt')::TIMESTAMPTZ=s));
    PERFORM pg_temp.meeting_assert('Reschedule slots include existing booking for guest',EXISTS (SELECT 1 FROM jsonb_array_elements(public.meeting_list_reschedule_slots(b,a,d,30)->'slots') x(slot) WHERE (slot->>'startsAt')::TIMESTAMPTZ=s));
    PERFORM pg_temp.meeting_expect_error('Outsider cannot list reschedule slots',format('SELECT public.meeting_list_reschedule_slots(%L,%L,%L,30)',o,a,d),'P0404');
    PERFORM pg_temp.meeting_expect_error('Past date rejected',format('SELECT public.meeting_list_reschedule_slots(%L,%L,%L,30)',b,a,d-10),'22023');
    PERFORM pg_temp.meeting_expect_error('Invalid duration rejected',format('SELECT public.meeting_list_reschedule_slots(%L,%L,%L,17)',b,a,d),'22023');
    v := public.meeting_create(b,'Guest conflict','','scheduled','one_on_one',s+interval '1 hour',30,2);
    PERFORM pg_temp.meeting_assert('Guest conflict excluded for host too',NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.meeting_list_reschedule_slots(h,a,d,30)->'slots') x(slot) WHERE (slot->>'startsAt')::TIMESTAMPTZ=s+interval '1 hour'));
    v := public.meeting_create(h,'Invitation','','scheduled','one_on_one',s+interval '2 hours',30,2);
    other_meeting := (v->>'meetingId')::UUID;
    PERFORM public.meeting_invite(h,other_meeting,b);
    PERFORM pg_temp.meeting_assert('Invitations identifiable in meeting list',EXISTS(SELECT 1 FROM jsonb_array_elements(public.meeting_list(b,'upcoming',20,0)->'meetings') x(item) WHERE item->>'meetingId'=other_meeting::TEXT AND item->>'participantStatus'='invited'));
    INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(h,b);
    PERFORM pg_temp.meeting_expect_error('Blocked booking profile unavailable',format('SELECT public.meeting_get_host_booking_page(%L,%L)',b,h),'P0404');
    PERFORM pg_temp.meeting_expect_error('Blocked reschedule unavailable',format('SELECT public.meeting_list_reschedule_slots(%L,%L,%L,30)',b,a,d),'P0404');
    DELETE FROM public.user_blocks WHERE blocker_id=h AND blocked_id=b;
    PERFORM public.meeting_set_preferences(h,FALSE,'everyone','UTC');
    PERFORM pg_temp.meeting_expect_error('Opt-out hides booking page',format('SELECT public.meeting_get_host_booking_page(%L,%L)',b,h),'P0404');
    PERFORM pg_temp.meeting_expect_error('Opt-out blocks reschedule slot listing',format('SELECT public.meeting_list_reschedule_slots(%L,%L,%L,30)',b,a,d),'P0404');
    FOREACH signature IN ARRAY ARRAY['public.meeting_list_reschedule_slots(bigint,uuid,date,integer)','public.meeting_get_host_booking_page(bigint,bigint)'] LOOP
        FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','tulinkup_backend'] LOOP
            PERFORM pg_temp.meeting_assert('RPC permission: '||signature||' / '||r,has_function_privilege(r,signature,'EXECUTE')=(r='tulinkup_backend'));
        END LOOP;
    END LOOP;
    PERFORM pg_temp.meeting_assert('Private record remains restricted',NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','tulinkup_backend']) z(role_name) WHERE has_function_privilege(role_name,'public.meeting_public_record(uuid,bigint)','EXECUTE')));
END;
$$;

SELECT test_name,result,detail,count(*) OVER() total_tests,count(*) FILTER(WHERE result='PASS') OVER() total_passed
FROM pg_temp.meeting_089_results ORDER BY n;

ROLLBACK;

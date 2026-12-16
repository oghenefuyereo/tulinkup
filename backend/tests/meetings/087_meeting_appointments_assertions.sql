-- Run against staging AFTER 087. All synthetic records are rolled back.
-- No existing records are edited or deleted. Identity counters may advance.
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE meeting_087_results (
    n INTEGER GENERATED ALWAYS AS IDENTITY,
    test_name TEXT NOT NULL,
    result TEXT NOT NULL,
    detail TEXT
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.meeting_assert(p_name TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO pg_temp.meeting_087_results(test_name, result, detail)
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
    h BIGINT := 870000000000 + floor(random() * 10000000)::BIGINT;
    b BIGINT := h + 1;
    o BIGINT := h + 2;
    t BIGINT := h + 3;
    u BIGINT := h + 4;
    stamp TEXT := replace(gen_random_uuid()::TEXT, '-', '');
    slug TEXT := 'meeting-test-' || stamp;
    d DATE := (clock_timestamp() AT TIME ZONE 'UTC')::DATE + 7;
    s TIMESTAMPTZ;
    v JSONB;
    a UUID;
    m UUID;
    c BIGINT;
    c2 BIGINT;
    campus BIGINT;
    app UUID := gen_random_uuid();
    volunteer_booking UUID := gen_random_uuid();
    legacy BIGINT;
    comm SMALLINT;
BEGIN
    s := (d + TIME '09:00') AT TIME ZONE 'UTC';
    SELECT platform_commission_percent INTO comm FROM public.platform_settings WHERE id = 1;

    INSERT INTO public.users (id, full_name, email, password_hash, role, account_status, email_verified_at)
    OVERRIDING SYSTEM VALUE
    VALUES (h, 'Synthetic student host', stamp || '-h@example.invalid', 'fixture-not-a-password', 'student', 'active', now()),
           (b, 'Synthetic booker', stamp || '-b@example.invalid', 'fixture-not-a-password', 'student', 'active', now()),
           (o, 'Synthetic outsider', stamp || '-o@example.invalid', 'fixture-not-a-password', 'student', 'active', now()),
           (t, 'Synthetic tutor', stamp || '-t@example.invalid', 'fixture-not-a-password', 'tutor', 'active', now()),
           (u, 'Synthetic unverified', stamp || '-u@example.invalid', 'fixture-not-a-password', 'student', 'active', NULL);

    PERFORM public.meeting_set_preferences(h, TRUE, 'nobody', 'UTC');
    PERFORM public.meeting_set_booking_link(h, slug, 'Free appointment', '', TRUE);
    PERFORM public.meeting_set_availability(h, NULL, extract(isodow FROM d)::INTEGER, TIME '09:00', TIME '12:00', TRUE);
    PERFORM public.meeting_set_availability(h, NULL, extract(isodow FROM d)::INTEGER, TIME '13:00', TIME '14:00', FALSE);

    v := public.meeting_list_booking_slots(b, slug, d, 60);
    PERFORM pg_temp.meeting_assert('Three-hour window offers nine 60-minute starts', jsonb_array_length(v->'slots') = 9);
    PERFORM pg_temp.meeting_assert('Disabled window not included', NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v->'slots') AS x(slot)
        WHERE (slot->>'startsAt')::TIMESTAMPTZ >= s + INTERVAL '4 hours'
    ));
    PERFORM pg_temp.meeting_assert('Host ID and free pricing', v->>'hostId' = h::TEXT AND (v->>'freeOfCharge')::BOOLEAN);
    PERFORM pg_temp.meeting_expect_error('Invalid duration', format('SELECT public.meeting_list_booking_slots(%L,%L,%L,17)',b,slug,d),'22023');
    PERFORM pg_temp.meeting_expect_error('Past date', format('SELECT public.meeting_list_booking_slots(%L,%L,%L,30)',b,slug,d-10),'22023');
    PERFORM pg_temp.meeting_expect_error('Unverified viewer', format('SELECT public.meeting_list_booking_slots(%L,%L,%L,30)',u,slug,d),'42501');
    PERFORM pg_temp.meeting_expect_error('Wrong expected host', format('SELECT public.meeting_book_appointment(%L,%L,%L,%L,30)',b,slug,o,s),'P0409');
    PERFORM pg_temp.meeting_expect_error('Self booking denied', format('SELECT public.meeting_book_appointment(%L,%L,%L,%L,30)',h,slug,h,s),'22023');
    PERFORM pg_temp.meeting_expect_error('Unaligned start denied', format('SELECT public.meeting_book_appointment(%L,%L,%L,%L,30)',b,slug,h,s+interval '1 minute'),'P0409');
    PERFORM pg_temp.meeting_expect_error('Outside availability denied', format('SELECT public.meeting_book_appointment(%L,%L,%L,%L,30)',b,slug,h,s+interval '5 hours'),'P0409');

    v := public.meeting_book_appointment(b, slug, h, s, 30);
    a := (v->>'meetingId')::UUID;
    PERFORM pg_temp.meeting_assert('Student without tutor approval hosts appointment', v->>'hostId' = h::TEXT AND v->>'meetingType' = 'appointment');
    PERFORM pg_temp.meeting_assert('Appointment is immediately scheduled and one-on-one', v->>'status' = 'scheduled' AND v->>'meetingMode' = 'one_on_one' AND (v->>'maxParticipants')::INTEGER=2);
    PERFORM pg_temp.meeting_assert('Booker automatically accepted', EXISTS (SELECT 1 FROM public.meeting_participants WHERE meeting_id=a AND user_id=b AND participant_status='accepted'));
    PERFORM pg_temp.meeting_assert('Booking audit recorded', (SELECT count(*) FROM public.meeting_audit_events WHERE meeting_id=a)=2);
    PERFORM pg_temp.meeting_assert('Appointment visible to host and booker', public.meeting_can_access(h,a) AND public.meeting_can_access(b,a));
    PERFORM pg_temp.meeting_assert('Outsider cannot access appointment', NOT public.meeting_can_access(o,a));
    PERFORM pg_temp.meeting_expect_error('Double booking rejected', format('SELECT public.meeting_book_appointment(%L,%L,%L,%L,30)',o,slug,h,s),'P0409');
    PERFORM pg_temp.meeting_assert('Booked interval removed from slots', NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(public.meeting_list_booking_slots(o,slug,d,30)->'slots') AS x(slot)
        WHERE (slot->>'startsAt')::TIMESTAMPTZ < s+interval '30 minutes'
    ));
    PERFORM pg_temp.meeting_assert('Adjacent interval remains bookable', public.meeting_slot_is_available(h,'UTC',s+interval '30 minutes',30,o));
    PERFORM pg_temp.meeting_expect_error('Host cannot overlap appointment with meeting', format('SELECT public.meeting_create(%L,%L,%L,%L,%L,%L,30,2)',h,'Overlap','','scheduled','one_on_one',s),'P0409');
    PERFORM pg_temp.meeting_expect_error('Booker cannot overlap appointment with meeting', format('SELECT public.meeting_create(%L,%L,%L,%L,%L,%L,30,2)',b,'Overlap','','scheduled','one_on_one',s),'P0409');

    -- Accepted participation, not merely an invitation, reserves a schedule.
    PERFORM public.meeting_set_preferences(b, FALSE, 'everyone', 'UTC');
    v := public.meeting_create(o,'Invitation collision','','scheduled','one_on_one',s,30,2);
    m := (v->>'meetingId')::UUID;
    PERFORM public.meeting_invite(o,m,b);
    PERFORM pg_temp.meeting_expect_error('Invited booker cannot accept overlapping meeting', format('SELECT public.meeting_respond(%L,%L,%L)',b,m,'accept'),'P0409');
    PERFORM pg_temp.meeting_expect_error('Appointment cannot be left through generic response', format('SELECT public.meeting_respond(%L,%L,%L)',b,a,'leave'),'P0409');
    PERFORM pg_temp.meeting_expect_error('Host cannot remove appointment booker', format('SELECT public.meeting_remove_participant(%L,%L,%L)',h,a,b),'P0409');

    -- Legacy tutoring write is rejected in the reverse direction.
    PERFORM pg_temp.meeting_expect_error('Tutoring booking overlapping appointment rejected', format(
       'INSERT INTO public.bookings(student_id,tutor_id,booking_date,booking_time,status,duration_minutes,student_note,subject_name,hourly_rate_cents,total_price_cents,platform_commission_cents,tutor_earnings_cents,currency,payment_status,platform_commission_percent) VALUES(%L,%L,%L,%L,''pending'',30,'''',''Test'',0,0,0,0,''CAD'',''not_required'',%L)',
       b,t,(s AT TIME ZONE 'America/Toronto')::DATE,(s AT TIME ZONE 'America/Toronto')::TIME,comm),'23P01');
    INSERT INTO public.bookings(student_id,tutor_id,booking_date,booking_time,status,duration_minutes,student_note,subject_name,hourly_rate_cents,total_price_cents,platform_commission_cents,tutor_earnings_cents,currency,payment_status,platform_commission_percent)
    VALUES (b,t,((s+interval '1 hour') AT TIME ZONE 'America/Toronto')::DATE,((s+interval '1 hour') AT TIME ZONE 'America/Toronto')::TIME,
            'pending',30,'','Test',0,0,0,0,'CAD','not_required',comm) RETURNING id INTO legacy;
    PERFORM pg_temp.meeting_assert('Legacy tutor booking blocks new appointments on booker side', NOT public.meeting_slot_is_available(h,'UTC',s+interval '1 hour',30,b));
    PERFORM pg_temp.meeting_expect_error('Reschedule cannot overwrite legacy booking', format('SELECT public.meeting_reschedule_appointment(%L,%L,%L,30)',b,a,s+interval '1 hour'),'P0409');
    PERFORM pg_temp.meeting_assert('Failed reschedule preserves old reservation', (SELECT starts_at=s FROM public.meeting_meetings WHERE meeting_id=a));

    -- Group-class teacher and student sides.
    INSERT INTO public.group_classes(tutor_id,title,description,subject,education_level,scheduled_at,duration_minutes,price_cents,minimum_students,maximum_students,status,platform_commission_percent)
    VALUES(t,'Synthetic course','Synthetic course','Test','University',s+interval '2 hours',30,0,1,2,'published',comm)
    RETURNING id INTO c;
    INSERT INTO public.group_class_enrollments(class_id,student_id,amount_paid_cents,currency,payment_status,enrollment_status,price_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent)
    VALUES(c,b,0,'CAD','not_required','confirmed',0,0,0,comm);
    PERFORM pg_temp.meeting_assert('Group host has conflict', public.meeting_has_legacy_conflict(t,s+interval '2 hours',s+interval '150 minutes'));
    PERFORM pg_temp.meeting_assert('Group enrollment blocks appointment', NOT public.meeting_slot_is_available(h,'UTC',s+interval '2 hours',30,b));
    PERFORM pg_temp.meeting_expect_error('Class enrollment overlapping appointment rejected', format(
        'UPDATE public.group_classes SET scheduled_at=%L WHERE id=%L',s,c),'23P01');

    INSERT INTO public.group_classes(tutor_id,title,description,subject,education_level,scheduled_at,duration_minutes,price_cents,minimum_students,maximum_students,status,platform_commission_percent)
    VALUES(t,'Second synthetic course','Synthetic course','Test','University',s,30,0,1,2,'published',comm)
    RETURNING id INTO c2;
    PERFORM pg_temp.meeting_expect_error('New group enrollment overlapping appointment rejected', format(
        'INSERT INTO public.group_class_enrollments(class_id,student_id,amount_paid_cents,currency,payment_status,enrollment_status,price_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent) VALUES(%L,%L,0,''CAD'',''not_required'',''confirmed'',0,0,0,%L)',
        c2,b,comm),'23P01');

    -- Campus fixtures use their real relational keys but no external messages.
    INSERT INTO public.campus_institutions(name,slug,country_code,institution_type)
    VALUES('Synthetic institution', 'fixture-'||stamp, 'CA','college') RETURNING id INTO campus;
    INSERT INTO public.campus_institution_domains(institution_id,domain)
    VALUES(campus,stamp||'.example.invalid');
    INSERT INTO public.campus_memberships(user_id,institution_id,affiliation_type,school_email_digest,verified_email_domain,verified_at)
    VALUES(h,campus,'student',encode(sha256(convert_to(stamp||'h','UTF8')),'hex'),stamp||'.example.invalid',now()),
          (b,campus,'student',encode(sha256(convert_to(stamp||'b','UTF8')),'hex'),stamp||'.example.invalid',now());
    INSERT INTO public.campus_volunteer_applications(application_id,user_id,institution_id,topic_type,topic_name,experience_summary,completed_course_confirmed,free_of_charge,guidelines_version)
    VALUES(app,h,campus,'subject','Synthetic topic','Synthetic experience for rollback-only tests',TRUE,TRUE,'fixture');
    PERFORM pg_temp.meeting_expect_error('Campus reverse conflict rejected', format(
        'INSERT INTO public.campus_volunteer_bookings(booking_id,student_id,volunteer_id,institution_id,application_id,topic_name,starts_at,ends_at,duration_minutes) VALUES(%L,%L,%L,%L,%L,''Synthetic topic'',%L,%L,30)',
        volunteer_booking,b,h,campus,app,s,s+interval '30 minutes'),'23P01');
    INSERT INTO public.campus_volunteer_bookings(booking_id,student_id,volunteer_id,institution_id,application_id,topic_name,starts_at,ends_at,duration_minutes)
    VALUES(volunteer_booking,b,h,campus,app,'Synthetic topic',s+interval '90 minutes',s+interval '2 hours',30);
    PERFORM pg_temp.meeting_assert('Campus booking prevents appointment', NOT public.meeting_slot_is_available(h,'UTC',s+interval '90 minutes',30,o));

    -- Reschedule and cancellation.
    PERFORM public.meeting_cancel(o,m);
    PERFORM pg_temp.meeting_expect_error('Outsider cannot reschedule', format('SELECT public.meeting_reschedule_appointment(%L,%L,%L,30)',o,a,s+interval '30 minutes'),'P0404');
    v := public.meeting_reschedule_appointment(b,a,s+interval '30 minutes',30);
    PERFORM pg_temp.meeting_assert('Reschedule preserves appointment ID', v->>'meetingId'=a::TEXT);
    PERFORM pg_temp.meeting_assert('Reschedule reserves new start', (v->>'startsAt')::TIMESTAMPTZ=s+interval '30 minutes');
    PERFORM pg_temp.meeting_assert('Reschedule releases old host slot for independent viewer', public.meeting_slot_is_available(h,'UTC',s,30,o));
    PERFORM pg_temp.meeting_assert('New slot is reserved', NOT public.meeting_slot_is_available(h,'UTC',s+interval '30 minutes',30,t));
    PERFORM pg_temp.meeting_expect_error('Outsider cannot cancel', format('SELECT public.meeting_cancel_appointment(%L,%L)',o,a),'P0404');

    PERFORM public.meeting_set_preferences(h,FALSE,'nobody','UTC');
    PERFORM pg_temp.meeting_expect_error('Disabled appointments unavailable', format('SELECT public.meeting_list_booking_slots(%L,%L,%L,30)',b,slug,d),'P0404');
    INSERT INTO public.user_blocks(blocker_id,blocked_id) VALUES(h,b);
    v := public.meeting_cancel_appointment(b,a);
    PERFORM pg_temp.meeting_assert('Blocked booker can cancel but sees no meeting title', v->>'status'='cancelled' AND NOT (v ? 'title'));
    v := public.meeting_cancel_appointment(b,a);
    PERFORM pg_temp.meeting_assert('Repeated cancellation is idempotent', v->>'status'='cancelled' AND (SELECT count(*) FROM public.meeting_audit_events WHERE meeting_id=a AND event_type='meeting_cancelled')=1);
    PERFORM pg_temp.meeting_assert('Cancelled appointment releases new slot', NOT public.meeting_has_meeting_conflict(h,s+interval '30 minutes',s+interval '60 minutes'));

    -- Daylight saving: deterministic canonical repeated time and nonexistent time.
    -- Direct slot check uses host availability; verify the conversion rule itself.
    PERFORM pg_temp.meeting_assert('Spring-forward invalid wall time is not round-trippable',
        ((TIMESTAMP '2027-03-14 02:30' AT TIME ZONE 'America/Toronto') AT TIME ZONE 'America/Toronto') <> TIMESTAMP '2027-03-14 02:30');
    PERFORM pg_temp.meeting_assert('Fall-back canonical time round-trips',
        ((TIMESTAMP '2027-11-07 01:30' AT TIME ZONE 'America/Toronto') AT TIME ZONE 'America/Toronto') = TIMESTAMP '2027-11-07 01:30');
END;
$$;

-- Permission checks: only backend executes the public RPCs.
INSERT INTO pg_temp.meeting_087_results(test_name,result,detail)
SELECT 'RPC permission: ' || p.proname || ' / ' || r.rolname,
       CASE WHEN has_function_privilege(r.rolname,p.oid,'EXECUTE') =
                   (r.rolname='tulinkup_backend') THEN 'PASS' ELSE 'FAIL' END, NULL
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN pg_roles r
WHERE n.nspname='public'
  AND p.proname IN ('meeting_list_booking_slots','meeting_book_appointment','meeting_reschedule_appointment','meeting_cancel_appointment')
  AND r.rolname IN ('anon','authenticated','service_role','tulinkup_backend');

INSERT INTO pg_temp.meeting_087_results(test_name,result,detail)
SELECT 'Private permissions: ' || p.proname,
       CASE WHEN NOT EXISTS (SELECT 1 FROM pg_roles r
            WHERE r.rolname IN ('anon','authenticated','service_role','tulinkup_backend')
              AND has_function_privilege(r.rolname,p.oid,'EXECUTE'))
       THEN 'PASS' ELSE 'FAIL' END, NULL
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN ('meeting_lock_schedules','meeting_has_meeting_conflict','meeting_has_legacy_conflict',
    'meeting_schedule_conflicts','meeting_guard_schedule','meeting_guard_participant_schedule','meeting_guard_legacy_schedule',
    'meeting_booking_context','meeting_validate_appointment_duration','meeting_slot_is_available');

SELECT test_name,result,detail,count(*) OVER () AS total_tests,
       count(*) FILTER(WHERE result='PASS') OVER () AS total_passed
FROM pg_temp.meeting_087_results ORDER BY n;
ROLLBACK;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE id = 1
        AND pricing_version = 1 AND platform_commission_percent = 20
        AND tutor_revenue_percent = 80 AND free_tutoring_enabled
        AND NOT paid_tutoring_enabled AND NOT tutor_transfers_enabled) THEN
        RAISE EXCEPTION 'Settings changed unexpectedly';
    END IF;
    IF (SELECT count(*) FROM public.bookings WHERE platform_commission_percent = 20) <> 3
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = 1 AND total_price_cents=2500 AND platform_commission_cents=500 AND tutor_earnings_cents=2000)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = 2 AND total_price_cents=0 AND platform_commission_cents=0 AND tutor_earnings_cents=0)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = 3 AND total_price_cents IS NULL AND platform_commission_cents IS NULL AND tutor_earnings_cents IS NULL)
       OR NOT EXISTS (SELECT 1 FROM public.group_classes WHERE id=1 AND price_cents=500 AND maximum_students=20 AND platform_commission_percent=20)
       OR (SELECT count(*) FROM public.group_class_enrollments WHERE platform_commission_percent=20) <> 2
       OR NOT EXISTS (SELECT 1 FROM public.group_class_enrollments WHERE id=1 AND price_cents=500 AND platform_commission_cents=100 AND tutor_earnings_cents=400)
       OR NOT EXISTS (SELECT 1 FROM public.payments WHERE id=1 AND amount_cents=2500 AND platform_commission_cents=500 AND tutor_earnings_cents=2000 AND platform_commission_percent=20)
    THEN
        RAISE EXCEPTION 'Historical monetary data changed';
    END IF;
    -- Legacy inserts omit the new column and still work.
    INSERT INTO public.bookings (id,hourly_rate_cents,total_price_cents,platform_commission_cents,tutor_earnings_cents)
        VALUES (4,0,0,0,0);
    IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id=4 AND platform_commission_percent=20) THEN
        RAISE EXCEPTION 'Legacy default not preserved';
    END IF;
    BEGIN
        UPDATE public.platform_settings SET platform_commission_percent=15 WHERE id=1;
        RAISE EXCEPTION 'Settings changed prematurely';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.bookings SET platform_commission_percent=15 WHERE id=1;
        RAISE EXCEPTION 'Snapshot changed prematurely';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.bookings SET platform_commission_cents=499 WHERE id=1;
        RAISE EXCEPTION 'Invalid stored split was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.group_class_enrollments SET tutor_earnings_cents=401 WHERE id=1;
        RAISE EXCEPTION 'Invalid enrollment split was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.bookings SET hourly_rate_cents=2501 WHERE id=1;
        RAISE EXCEPTION 'Legacy rate restriction was removed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.group_classes SET price_cents=1001 WHERE id=1;
        RAISE EXCEPTION 'Legacy group price restriction was removed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        UPDATE public.payments SET platform_commission_cents=499,tutor_earnings_cents=2001 WHERE id=1;
        RAISE EXCEPTION 'Legacy payment restriction was removed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END $$;
SELECT 'PASS: historical amounts, defaults, constraints and payment flags preserved' AS result;

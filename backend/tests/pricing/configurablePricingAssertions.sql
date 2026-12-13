-- Disposable cluster only. This script never targets Supabase.
BEGIN;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE id=1
        AND pricing_version=1 AND max_private_hourly_rate_cents=2500
        AND max_group_price_cents=1000 AND max_group_students=20
        AND max_group_revenue_cents=10000 AND platform_commission_percent=20
        AND tutor_revenue_percent=80 AND free_tutoring_enabled
        AND NOT paid_tutoring_enabled AND NOT tutor_transfers_enabled)
    THEN RAISE EXCEPTION 'Unexpected default settings'; END IF;
    IF has_column_privilege('tulinkup_backend','public.platform_settings','platform_commission_percent','UPDATE')
       OR has_column_privilege('pricing_untrusted','public.platform_settings','platform_commission_percent','SELECT')
       OR NOT has_column_privilege('tulinkup_backend','public.bookings','platform_commission_percent','INSERT')
       OR NOT has_column_privilege('tulinkup_backend','public.group_classes','platform_commission_percent','UPDATE')
       OR has_column_privilege('tulinkup_backend','public.payments','platform_commission_percent','UPDATE')
    THEN RAISE EXCEPTION 'Unexpected grants'; END IF;
END $$;

-- The old lock policy continues to reject mutations, including on its lock column.
SET LOCAL ROLE tulinkup_backend;
SELECT id FROM public.platform_settings WHERE id=1 FOR SHARE;
DO $$ BEGIN
    BEGIN
        UPDATE public.platform_settings SET id=1 WHERE id=1;
        RAISE EXCEPTION 'Lock policy permitted mutation';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;
RESET ROLE;

-- Owner-only synthetic settings update: verify wider ranges and generated split.
UPDATE public.platform_settings SET
    min_private_hourly_rate_cents=500, max_private_hourly_rate_cents=10000,
    min_group_price_cents=100, max_group_price_cents=5000,
    max_group_students=50, max_group_revenue_cents=100000,
    platform_commission_percent=27, pricing_version=2
WHERE id=1;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE id=1
        AND tutor_revenue_percent=73 AND platform_commission_percent=27
        AND NOT paid_tutoring_enabled AND NOT tutor_transfers_enabled)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id=1 AND total_price_cents=2500
        AND platform_commission_cents=500 AND tutor_earnings_cents=2000 AND platform_commission_percent=20)
       OR NOT EXISTS (SELECT 1 FROM public.group_classes WHERE id=1 AND price_cents=500 AND platform_commission_percent=20)
       OR NOT EXISTS (SELECT 1 FROM public.group_class_enrollments WHERE id=1 AND price_cents=500
        AND platform_commission_cents=100 AND tutor_earnings_cents=400 AND platform_commission_percent=20)
       OR NOT EXISTS (SELECT 1 FROM public.payments WHERE id=1 AND amount_cents=2500
        AND platform_commission_cents=500 AND tutor_earnings_cents=2000 AND platform_commission_percent=20)
    THEN RAISE EXCEPTION 'Historical agreement changed'; END IF;
END $$;

INSERT INTO public.tutor_profiles VALUES (2,100);
INSERT INTO public.bookings (id,hourly_rate_cents,total_price_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent)
    VALUES (10,10000,10000,2700,7300,27),(11,0,0,0,0,27),(12,10000,10000,0,10000,0);
INSERT INTO public.group_classes (id,price_cents,maximum_students,platform_commission_percent)
    VALUES (10,5000,20,27),(11,0,50,27);
INSERT INTO public.group_class_enrollments (id,price_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent)
    VALUES (10,5000,1350,3650,27);
INSERT INTO public.payments (id,amount_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent)
    VALUES (10,10000,2700,7300,27),(11,101,51,50,50);

DO $$ BEGIN
    BEGIN UPDATE public.platform_settings SET platform_commission_percent=27.5 WHERE id=1;
        RAISE EXCEPTION 'Fractional commission accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.platform_settings SET platform_commission_percent=51 WHERE id=1;
        RAISE EXCEPTION 'Commission above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.platform_settings SET max_private_hourly_rate_cents=10001 WHERE id=1;
        RAISE EXCEPTION 'Private rate above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.platform_settings SET max_group_revenue_cents=9999 WHERE id=1;
        RAISE EXCEPTION 'Inconsistent group cap accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_classes SET maximum_students=21 WHERE id=10;
        RAISE EXCEPTION 'Group revenue above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_classes SET maximum_students=51 WHERE id=11;
        RAISE EXCEPTION 'Group capacity above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.tutor_profiles SET hourly_rate=100.01 WHERE id=2;
        RAISE EXCEPTION 'Tutor rate above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.bookings SET hourly_rate_cents=10001 WHERE id=10;
        RAISE EXCEPTION 'Booking rate above ceiling accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_class_enrollments SET price_cents=5001 WHERE id=10;
        RAISE EXCEPTION 'Enrollment cap exceeded'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.bookings SET platform_commission_cents=2699,tutor_earnings_cents=7301 WHERE id=10;
        RAISE EXCEPTION 'Incorrect booking split accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_class_enrollments SET platform_commission_cents=1349,tutor_earnings_cents=3651 WHERE id=10;
        RAISE EXCEPTION 'Incorrect enrollment split accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.payments SET platform_commission_cents=2699,tutor_earnings_cents=7301 WHERE id=10;
        RAISE EXCEPTION 'Incorrect payment split accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS: widened bounds, version, generated shares, historical money, RLS lock, snapshot grants and split rejection' AS result;

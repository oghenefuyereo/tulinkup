BEGIN;
-- SQL-level grants and RLS, including operator-only readiness/payment flags.
DO $$ BEGIN
    IF NOT has_column_privilege('tulinkup_backend','public.platform_settings','platform_commission_percent','UPDATE')
       OR has_column_privilege('tulinkup_backend','public.platform_settings','id','UPDATE')
       OR has_column_privilege('tulinkup_backend','public.platform_settings','paid_tutoring_enabled','UPDATE')
       OR has_column_privilege('tulinkup_backend','public.platform_settings','tutor_transfers_enabled','UPDATE')
       OR has_column_privilege('tulinkup_backend','public.platform_settings','pricing_editing_ready','UPDATE')
       OR has_table_privilege('tulinkup_backend','public.platform_settings','UPDATE')
       OR has_column_privilege('pricing_untrusted','public.platform_settings','platform_commission_percent','UPDATE')
    THEN RAISE EXCEPTION 'Unexpected pricing rights'; END IF;
END $$;
SET LOCAL ROLE tulinkup_backend;
SELECT id FROM public.platform_settings WHERE id=1 FOR SHARE;
DO $$ BEGIN
    BEGIN UPDATE public.platform_settings SET paid_tutoring_enabled=true WHERE id=1;
      RAISE EXCEPTION 'Payment flag mutation allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN UPDATE public.platform_settings SET platform_commission_percent=30 WHERE id=1;
      RAISE EXCEPTION 'Unversioned update accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
UPDATE public.platform_settings SET platform_commission_percent=27,pricing_version=2,updated_by=7,updated_at=now() WHERE id=1;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.platform_settings WHERE id=1 AND tutor_revenue_percent=73 AND pricing_version=2)
    THEN RAISE EXCEPTION 'Expected pricing change missing'; END IF;
    BEGIN UPDATE public.bookings SET platform_commission_percent=27,platform_commission_cents=675,tutor_earnings_cents=1825 WHERE id=1;
      RAISE EXCEPTION 'Historical booking modified'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.payments SET platform_commission_percent=27,platform_commission_cents=675,tutor_earnings_cents=1825 WHERE id=1;
      RAISE EXCEPTION 'Historical payment modified'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_classes SET platform_commission_percent=27 WHERE id=1;
      RAISE EXCEPTION 'Published class modified'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN UPDATE public.group_class_enrollments SET platform_commission_percent=27,platform_commission_cents=135,tutor_earnings_cents=365 WHERE id=1;
      RAISE EXCEPTION 'Historical enrollment modified'; EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN INSERT INTO public.bookings (id,hourly_rate_cents,total_price_cents,platform_commission_cents,tutor_earnings_cents) VALUES (99,0,0,0,0);
      RAISE EXCEPTION 'Legacy insert default remained'; EXCEPTION WHEN not_null_violation THEN NULL; END;
END $$;
-- Existing status-only changes and explicit draft writes must continue working.
UPDATE public.bookings SET status='accepted' WHERE id=1;
UPDATE public.payments SET payment_status='paid' WHERE id=1;
INSERT INTO public.group_classes (id,price_cents,maximum_students,platform_commission_percent,status)
    VALUES(10,500,10,20,'draft');
UPDATE public.group_classes SET platform_commission_percent=27,status='published' WHERE id=10;
-- A cancelled enrollment may form a new agreement only at its class's terms.
INSERT INTO public.group_class_enrollments (id,price_cents,platform_commission_cents,tutor_earnings_cents,platform_commission_percent,class_id,enrollment_status)
    VALUES(10,NULL,NULL,NULL,20,10,'cancelled');
UPDATE public.group_class_enrollments SET enrollment_status='confirmed',price_cents=500,platform_commission_cents=135,
    tutor_earnings_cents=365,platform_commission_percent=27 WHERE id=10;
RESET ROLE;
UPDATE public.platform_settings SET pricing_editing_ready=false WHERE id=1;
SET LOCAL ROLE tulinkup_backend;
SELECT id FROM public.platform_settings WHERE id=1 FOR SHARE;
DO $$ BEGIN
    BEGIN UPDATE public.platform_settings SET platform_commission_percent=28,pricing_version=3,updated_by=7,updated_at=now() WHERE id=1;
     RAISE EXCEPTION 'Database switch did not block mutation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS: narrow grants, RLS, version guard, historical immutability, draft/re-enrollment and missing legacy default' AS result;

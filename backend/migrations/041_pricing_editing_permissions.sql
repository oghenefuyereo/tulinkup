-- Step 6B.2: prepare narrow settings writes, protect agreement records.
-- Apply only AFTER 039/040 and compatible new backend deployment; never enable
-- PLATFORM_PRICING_EDITING_ENABLED until staging tests and operator approval.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

LOCK TABLE public.platform_settings, public.bookings, public.group_classes,
    public.group_class_enrollments, public.payments IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.platform_settings
        WHERE id=1 AND pricing_version=1 AND platform_commission_percent=20
          AND tutor_revenue_percent=80 AND NOT paid_tutoring_enabled
          AND NOT tutor_transfers_enabled
    ) THEN RAISE EXCEPTION 'Unexpected pricing state'; END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='tulinkup_backend'
          AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
          AND NOT rolcreaterole AND NOT rolcreatedb
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c
        WHERE c.oid='public.platform_settings'::regclass AND c.relrowsecurity
          AND pg_get_userbyid(c.relowner)<>'tulinkup_backend'
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname='public' AND tablename='platform_settings'
          AND policyname='backend_settings_lock' AND cmd='UPDATE'
          AND roles=ARRAY['tulinkup_backend']::name[] AND qual='true' AND with_check='false'
    ) OR has_table_privilege('tulinkup_backend','public.platform_settings','UPDATE')
      OR NOT has_column_privilege('tulinkup_backend','public.platform_settings','id','UPDATE')
    THEN RAISE EXCEPTION 'Unexpected platform settings security configuration'; END IF;
END $$;

-- Server switches are independent from this database readiness marker.
ALTER TABLE public.platform_settings
    ADD COLUMN pricing_editing_ready boolean NOT NULL DEFAULT true;
GRANT SELECT (pricing_editing_ready) ON public.platform_settings TO tulinkup_backend;
REVOKE UPDATE (id) ON public.platform_settings FROM tulinkup_backend;
GRANT UPDATE (
    min_private_hourly_rate_cents,max_private_hourly_rate_cents,
    min_group_price_cents,max_group_price_cents,max_group_students,
    max_group_revenue_cents,platform_commission_percent,pricing_version,
    updated_by,updated_at
) ON public.platform_settings TO tulinkup_backend;

-- Keep USING true for SELECT FOR SHARE even if operator later disables editing.
ALTER POLICY backend_settings_lock ON public.platform_settings TO tulinkup_backend
    USING (true)
    WITH CHECK (id=1 AND pricing_editing_ready AND NOT paid_tutoring_enabled AND NOT tutor_transfers_enabled);

-- Verify the restricted backend cannot modify any other setting through an
-- unexpected effective grant. Existing table-level SELECT remains unchanged.
DO $$
DECLARE column_record record;
BEGIN
    FOR column_record IN SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='platform_settings'
      AND column_name NOT IN ('min_private_hourly_rate_cents','max_private_hourly_rate_cents',
        'min_group_price_cents','max_group_price_cents','max_group_students','max_group_revenue_cents',
        'platform_commission_percent','pricing_version','updated_by','updated_at')
    LOOP
      IF has_column_privilege('tulinkup_backend','public.platform_settings',column_record.column_name,'UPDATE') THEN
        RAISE EXCEPTION 'Unexpected UPDATE grant on protected setting: %',column_record.column_name;
      END IF;
    END LOOP;
    IF has_table_privilege('tulinkup_backend','public.platform_settings','INSERT,DELETE,TRUNCATE')
    THEN RAISE EXCEPTION 'Unexpected settings table mutation grant'; END IF;
END $$;

-- Require each backend pricing update to advance the version and record an actor.
-- Application authentication, MFA and audit remain enforced by the backend service.
CREATE FUNCTION public.guard_platform_pricing_update() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
    IF current_user='tulinkup_backend' AND (
        NEW.pricing_version IS DISTINCT FROM OLD.pricing_version + 1
        OR NEW.updated_by IS NULL OR NEW.updated_at IS NULL
        OR ROW(NEW.min_private_hourly_rate_cents,NEW.max_private_hourly_rate_cents,
            NEW.min_group_price_cents,NEW.max_group_price_cents,NEW.max_group_students,
            NEW.max_group_revenue_cents,NEW.platform_commission_percent)
        IS NOT DISTINCT FROM ROW(OLD.min_private_hourly_rate_cents,OLD.max_private_hourly_rate_cents,
            OLD.min_group_price_cents,OLD.max_group_price_cents,OLD.max_group_students,
            OLD.max_group_revenue_cents,OLD.platform_commission_percent)
    ) THEN RAISE EXCEPTION 'Invalid pricing revision' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_platform_pricing_update BEFORE UPDATE ON public.platform_settings
    FOR EACH ROW EXECUTE FUNCTION public.guard_platform_pricing_update();

-- The hosted backend already has table-level UPDATE grants on these tables;
-- these row triggers protect agreed financial terms even under those grants.
CREATE FUNCTION public.guard_booking_pricing_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
    IF ROW(NEW.hourly_rate_cents,NEW.total_price_cents,NEW.platform_commission_cents,
           NEW.tutor_earnings_cents,NEW.platform_commission_percent,NEW.currency)
        IS DISTINCT FROM
       ROW(OLD.hourly_rate_cents,OLD.total_price_cents,OLD.platform_commission_cents,
           OLD.tutor_earnings_cents,OLD.platform_commission_percent,OLD.currency)
    THEN RAISE EXCEPTION 'Booking pricing is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_booking_pricing_snapshot BEFORE UPDATE ON public.bookings
    FOR EACH ROW EXECUTE FUNCTION public.guard_booking_pricing_snapshot();

CREATE FUNCTION public.guard_payment_pricing_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
    IF ROW(NEW.amount_cents,NEW.platform_commission_cents,NEW.tutor_earnings_cents,
           NEW.platform_commission_percent,NEW.currency)
       IS DISTINCT FROM
       ROW(OLD.amount_cents,OLD.platform_commission_cents,OLD.tutor_earnings_cents,
           OLD.platform_commission_percent,OLD.currency)
    THEN RAISE EXCEPTION 'Payment pricing is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_payment_pricing_snapshot BEFORE UPDATE ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.guard_payment_pricing_snapshot();

CREATE FUNCTION public.guard_published_group_pricing() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
    IF OLD.status <> 'draft' AND (
        NEW.status='draft' OR
        ROW(NEW.price_cents,NEW.minimum_students,NEW.maximum_students,NEW.platform_commission_percent,NEW.currency)
        IS DISTINCT FROM
        ROW(OLD.price_cents,OLD.minimum_students,OLD.maximum_students,OLD.platform_commission_percent,OLD.currency)
    ) THEN RAISE EXCEPTION 'Published class pricing is immutable' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_published_group_pricing BEFORE UPDATE ON public.group_classes
    FOR EACH ROW EXECUTE FUNCTION public.guard_published_group_pricing();

CREATE FUNCTION public.guard_enrollment_pricing_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
    IF ROW(NEW.price_cents,NEW.platform_commission_cents,NEW.tutor_earnings_cents,
           NEW.platform_commission_percent,NEW.currency)
       IS DISTINCT FROM
       ROW(OLD.price_cents,OLD.platform_commission_cents,OLD.tutor_earnings_cents,
           OLD.platform_commission_percent,OLD.currency)
    THEN
        -- The existing free/unpaid re-enrollment workflow may form a new
        -- agreement from a cancelled row, but only at its class's stored terms.
        IF (OLD.enrollment_status='cancelled' AND NEW.enrollment_status='confirmed'
            AND OLD.class_id=NEW.class_id AND OLD.student_id=NEW.student_id
            AND OLD.amount_paid_cents=0 AND NEW.amount_paid_cents=0
            AND OLD.payment_status IN ('not_required','unpaid','failed')
            AND NEW.payment_status IN ('not_required','unpaid')
            AND EXISTS (SELECT 1 FROM public.group_classes c WHERE c.id=NEW.class_id
                AND c.status='published' AND c.price_cents=NEW.price_cents
                AND c.platform_commission_percent=NEW.platform_commission_percent
                AND c.currency=NEW.currency)) IS NOT TRUE
        THEN RAISE EXCEPTION 'Enrollment pricing is immutable' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER guard_enrollment_pricing_snapshot BEFORE UPDATE ON public.group_class_enrollments
    FOR EACH ROW EXECUTE FUNCTION public.guard_enrollment_pricing_snapshot();

-- Remove the legacy implicit 20% default only once the compatible backend owns
-- traffic. Old insert paths now fail closed instead of silently mispricing.
ALTER TABLE public.bookings ALTER COLUMN platform_commission_percent DROP DEFAULT;
ALTER TABLE public.group_classes ALTER COLUMN platform_commission_percent DROP DEFAULT;
ALTER TABLE public.group_class_enrollments ALTER COLUMN platform_commission_percent DROP DEFAULT;
ALTER TABLE public.payments ALTER COLUMN platform_commission_percent DROP DEFAULT;

COMMIT;

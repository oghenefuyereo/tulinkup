-- Step 6A: widen absolute database bounds, without enabling pricing editing.
-- Run after migration 039. Preserve defaults, historical rows, payment flags and RLS.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE public.platform_settings, public.tutor_profiles, public.bookings,
    public.group_classes, public.group_class_enrollments, public.payments
    IN ACCESS EXCLUSIVE MODE;

-- Refuse a different pricing state, missing snapshot migration, or missing RLS lock.
DO $$
BEGIN
    IF (SELECT count(*) FROM public.platform_settings) <> 1 OR NOT EXISTS (
        SELECT 1 FROM public.platform_settings
        WHERE id=1 AND pricing_version=1 AND platform_commission_percent=20
          AND tutor_revenue_percent=80 AND min_private_hourly_rate_cents=0
          AND max_private_hourly_rate_cents=2500 AND min_group_price_cents=0
          AND max_group_price_cents=1000 AND min_group_capacity=2
          AND max_group_students=20 AND max_group_revenue_cents=10000
          AND currency='CAD' AND max_private_students=1
          AND paid_tutoring_enabled IS FALSE AND tutor_transfers_enabled IS FALSE
    ) THEN RAISE EXCEPTION 'Unexpected pricing baseline; review before migration'; END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname='platform_settings' AND c.relrowsecurity
    ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname='public' AND tablename='platform_settings'
          AND policyname='backend_settings_lock' AND cmd='UPDATE'
          AND roles=ARRAY['tulinkup_backend']::name[]
          AND qual='true' AND with_check='false'
    ) THEN RAISE EXCEPTION 'Expected platform settings RLS lock is missing'; END IF;
END $$;

-- These checks are absolute safety ceilings. Current editable limits are still
-- read from platform_settings and enforced by the backend in a transaction.
ALTER TABLE public.platform_settings
    DROP CONSTRAINT platform_settings_private_pricing_check,
    ADD CONSTRAINT platform_settings_private_pricing_check CHECK (
        min_private_hourly_rate_cents >= 0
        AND max_private_hourly_rate_cents >= min_private_hourly_rate_cents
        AND max_private_hourly_rate_cents <= 10000),
    DROP CONSTRAINT platform_settings_group_pricing_check,
    ADD CONSTRAINT platform_settings_group_pricing_check CHECK (
        min_group_price_cents >= 0 AND max_group_price_cents >= min_group_price_cents
        AND max_group_price_cents <= 5000),
    DROP CONSTRAINT platform_settings_group_capacity_check,
    ADD CONSTRAINT platform_settings_group_capacity_check CHECK (
        min_group_capacity >= 2 AND max_group_students >= min_group_capacity
        AND max_group_students <= 50),
    DROP CONSTRAINT platform_settings_group_revenue_check,
    ADD CONSTRAINT platform_settings_group_revenue_check CHECK (
        max_group_revenue_cents >= 0 AND max_group_revenue_cents <= 100000
        AND max_group_price_cents::bigint * min_group_capacity <= max_group_revenue_cents),
    DROP CONSTRAINT platform_settings_commission_check,
    ADD CONSTRAINT platform_settings_commission_check CHECK (
        platform_commission_percent BETWEEN 0 AND 50
        AND platform_commission_percent=trunc(platform_commission_percent));

ALTER TABLE public.tutor_profiles
    DROP CONSTRAINT tutor_profiles_hourly_rate_check,
    ADD CONSTRAINT tutor_profiles_hourly_rate_check CHECK (hourly_rate BETWEEN 0 AND 100);

ALTER TABLE public.bookings
    DROP CONSTRAINT bookings_hourly_rate_cents_check,
    ADD CONSTRAINT bookings_hourly_rate_cents_check CHECK (hourly_rate_cents BETWEEN 0 AND 10000),
    DROP CONSTRAINT bookings_commission_snapshot_check,
    ADD CONSTRAINT bookings_commission_snapshot_check CHECK (platform_commission_percent BETWEEN 0 AND 50);

ALTER TABLE public.group_classes
    DROP CONSTRAINT group_classes_price_cents_check,
    ADD CONSTRAINT group_classes_price_cents_check CHECK (price_cents BETWEEN 0 AND 5000),
    DROP CONSTRAINT group_classes_maximum_students_check,
    ADD CONSTRAINT group_classes_maximum_students_check CHECK (maximum_students BETWEEN 2 AND 50),
    DROP CONSTRAINT group_classes_maximum_revenue_check,
    ADD CONSTRAINT group_classes_maximum_revenue_check CHECK (price_cents::bigint * maximum_students <= 100000),
    DROP CONSTRAINT group_classes_commission_snapshot_check,
    ADD CONSTRAINT group_classes_commission_snapshot_check CHECK (platform_commission_percent BETWEEN 0 AND 50);

ALTER TABLE public.group_class_enrollments
    DROP CONSTRAINT group_class_enrollments_price_cents_check,
    ADD CONSTRAINT group_class_enrollments_price_cents_check CHECK (price_cents BETWEEN 0 AND 5000),
    DROP CONSTRAINT group_enrollments_commission_snapshot_check,
    ADD CONSTRAINT group_enrollments_commission_snapshot_check CHECK (platform_commission_percent BETWEEN 0 AND 50);

-- The exact split checks from 039 remain in force for all historical records.
ALTER TABLE public.payments
    DROP CONSTRAINT payments_commission_rate_check,
    DROP CONSTRAINT payments_commission_snapshot_check,
    ADD CONSTRAINT payments_commission_snapshot_check CHECK (platform_commission_percent BETWEEN 0 AND 50);

-- Extend existing backend column-level access only for the new snapshot fields.
-- No settings UPDATE permission or RLS policy is opened in this migration.
GRANT SELECT (pricing_version) ON public.platform_settings TO tulinkup_backend;
GRANT SELECT (platform_commission_percent), INSERT (platform_commission_percent)
    ON public.bookings, public.payments
    TO tulinkup_backend;
GRANT SELECT (platform_commission_percent), INSERT (platform_commission_percent),
    UPDATE (platform_commission_percent)
    ON public.group_classes, public.group_class_enrollments
    TO tulinkup_backend;

COMMIT;

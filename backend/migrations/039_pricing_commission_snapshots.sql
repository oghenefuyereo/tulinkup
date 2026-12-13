-- Phase 2: additive preparation only. Do not enable adjustable settings here.
-- The existing checks, payment flags, RLS, grants, and monetary amounts stay intact.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE public.platform_settings, public.bookings, public.group_classes,
    public.group_class_enrollments, public.payments
    IN ACCESS EXCLUSIVE MODE;

-- Prevent assigning the historical default to data from a different pricing era.
DO $$
BEGIN
    IF (SELECT count(*) FROM public.platform_settings) <> 1
       OR NOT EXISTS (
         SELECT 1 FROM public.platform_settings
         WHERE id = 1 AND platform_commission_percent = 20.00
           AND tutor_revenue_percent = 80.00
           AND paid_tutoring_enabled IS FALSE
           AND tutor_transfers_enabled IS FALSE
       )
    THEN
        RAISE EXCEPTION 'Expected legacy 20/80 pricing and disabled payments/transfers';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.bookings
        WHERE platform_commission_cents IS DISTINCT FROM round(total_price_cents::numeric * 0.20)
           OR tutor_earnings_cents IS DISTINCT FROM (total_price_cents::bigint - platform_commission_cents::bigint)
    ) OR EXISTS (
        SELECT 1 FROM public.group_class_enrollments
        WHERE platform_commission_cents IS DISTINCT FROM round(price_cents::numeric * 0.20)
           OR tutor_earnings_cents IS DISTINCT FROM (price_cents::bigint - platform_commission_cents::bigint)
    ) OR EXISTS (
        SELECT 1 FROM public.payments
        WHERE platform_commission_cents IS DISTINCT FROM round(amount_cents::numeric * 0.20)
           OR tutor_earnings_cents IS DISTINCT FROM (amount_cents::bigint - platform_commission_cents::bigint)
    ) THEN
        RAISE EXCEPTION 'Historical pricing mismatch; investigate before migrating';
    END IF;
END $$;

-- This revision is reserved for future optimistic concurrency checks.
ALTER TABLE public.platform_settings
    ADD COLUMN pricing_version integer NOT NULL DEFAULT 1,
    ADD CONSTRAINT platform_settings_pricing_version_check CHECK (pricing_version >= 1);

-- Each agreement will eventually record the percentage applicable at formation.
-- The temporary 20-only checks intentionally prevent activation before the
-- remaining application and authorization changes are reviewed.
ALTER TABLE public.group_classes
    ADD COLUMN platform_commission_percent smallint NOT NULL DEFAULT 20,
    ADD CONSTRAINT group_classes_commission_snapshot_check CHECK (platform_commission_percent = 20);

ALTER TABLE public.bookings
    ADD COLUMN platform_commission_percent smallint NOT NULL DEFAULT 20,
    ADD CONSTRAINT bookings_commission_snapshot_check CHECK (platform_commission_percent = 20),
    ADD CONSTRAINT bookings_snapshot_split_check CHECK (
        (total_price_cents IS NULL AND platform_commission_cents IS NULL AND tutor_earnings_cents IS NULL)
        OR (
            total_price_cents IS NOT NULL AND platform_commission_cents IS NOT NULL
            AND tutor_earnings_cents IS NOT NULL
            AND platform_commission_cents = round(total_price_cents::numeric * platform_commission_percent / 100)
            AND (platform_commission_cents::bigint + tutor_earnings_cents::bigint) = total_price_cents
        )
    );

ALTER TABLE public.group_class_enrollments
    ADD COLUMN platform_commission_percent smallint NOT NULL DEFAULT 20,
    ADD CONSTRAINT group_enrollments_commission_snapshot_check CHECK (platform_commission_percent = 20),
    ADD CONSTRAINT group_enrollments_snapshot_split_check CHECK (
        (price_cents IS NULL AND platform_commission_cents IS NULL AND tutor_earnings_cents IS NULL)
        OR (
            price_cents IS NOT NULL AND platform_commission_cents IS NOT NULL
            AND tutor_earnings_cents IS NOT NULL
            AND platform_commission_cents = round(price_cents::numeric * platform_commission_percent / 100)
            AND (platform_commission_cents::bigint + tutor_earnings_cents::bigint) = price_cents
        )
    );

ALTER TABLE public.payments
    ADD COLUMN platform_commission_percent smallint NOT NULL DEFAULT 20,
    ADD CONSTRAINT payments_commission_snapshot_check CHECK (platform_commission_percent = 20),
    ADD CONSTRAINT payments_snapshot_split_check CHECK (
        platform_commission_cents = round(amount_cents::numeric * platform_commission_percent / 100)
        AND (platform_commission_cents::bigint + tutor_earnings_cents::bigint) = amount_cents
    );

-- No DROP CONSTRAINT, UPDATE of money, payment activation or permission change.
COMMIT;

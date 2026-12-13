-- Disposable database only. This is a minimal fixture, not a production schema.
CREATE TABLE public.platform_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    currency text NOT NULL DEFAULT 'CAD',
    min_private_hourly_rate_cents integer NOT NULL DEFAULT 0,
    max_private_hourly_rate_cents integer NOT NULL DEFAULT 2500,
    max_private_students integer NOT NULL DEFAULT 1,
    min_group_price_cents integer NOT NULL DEFAULT 0,
    max_group_price_cents integer NOT NULL DEFAULT 1000,
    min_group_capacity integer NOT NULL DEFAULT 2,
    max_group_students integer NOT NULL DEFAULT 20,
    max_group_revenue_cents integer NOT NULL DEFAULT 10000,
    CONSTRAINT platform_settings_private_pricing_check CHECK (min_private_hourly_rate_cents >= 0 AND max_private_hourly_rate_cents >= min_private_hourly_rate_cents AND max_private_hourly_rate_cents <= 2500),
    CONSTRAINT platform_settings_group_pricing_check CHECK (min_group_price_cents >= 0 AND max_group_price_cents >= min_group_price_cents AND max_group_price_cents <= 1000),
    CONSTRAINT platform_settings_group_capacity_check CHECK (min_group_capacity >= 2 AND max_group_students >= min_group_capacity AND max_group_students <= 20),
    CONSTRAINT platform_settings_group_revenue_check CHECK (max_group_revenue_cents >= 0 AND max_group_revenue_cents <= 10000 AND min_group_price_cents::bigint * min_group_capacity <= max_group_revenue_cents),
    platform_commission_percent numeric(5,2) NOT NULL DEFAULT 20
        CONSTRAINT platform_settings_commission_check CHECK (platform_commission_percent = 20),
    tutor_revenue_percent numeric(5,2) GENERATED ALWAYS AS (100.00 - platform_commission_percent) STORED,
    free_tutoring_enabled boolean NOT NULL DEFAULT true,
    paid_tutoring_enabled boolean NOT NULL DEFAULT false,
    tutor_transfers_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE public.bookings (
    id integer PRIMARY KEY,
    hourly_rate_cents integer CONSTRAINT bookings_hourly_rate_cents_check CHECK (hourly_rate_cents BETWEEN 0 AND 2500),
    total_price_cents integer CHECK (total_price_cents >= 0),
    platform_commission_cents integer CHECK (platform_commission_cents >= 0),
    tutor_earnings_cents integer CHECK (tutor_earnings_cents >= 0)
);
CREATE TABLE public.group_classes (
    id integer PRIMARY KEY,
    price_cents integer NOT NULL CONSTRAINT group_classes_price_cents_check CHECK (price_cents BETWEEN 0 AND 1000),
    maximum_students integer NOT NULL CONSTRAINT group_classes_maximum_students_check CHECK (maximum_students BETWEEN 2 AND 20),
    CONSTRAINT group_classes_maximum_revenue_check CHECK (price_cents::bigint * maximum_students <= 10000)
);
CREATE TABLE public.group_class_enrollments (
    id integer PRIMARY KEY,
    price_cents integer CONSTRAINT group_class_enrollments_price_cents_check CHECK (price_cents BETWEEN 0 AND 1000),
    platform_commission_cents integer CHECK (platform_commission_cents >= 0),
    tutor_earnings_cents integer CHECK (tutor_earnings_cents >= 0)
);
CREATE TABLE public.payments (
    id integer PRIMARY KEY,
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    platform_commission_cents integer NOT NULL CHECK (platform_commission_cents >= 0),
    tutor_earnings_cents integer NOT NULL CHECK (tutor_earnings_cents >= 0),
    CONSTRAINT payments_commission_rate_check CHECK (platform_commission_cents = round(amount_cents::numeric * 0.20)),
    CONSTRAINT payments_revenue_split_check CHECK (platform_commission_cents::bigint + tutor_earnings_cents::bigint = amount_cents)
);
INSERT INTO public.platform_settings (id) VALUES (1);
INSERT INTO public.bookings VALUES (1,2500,2500,500,2000),(2,0,0,0,0),(3,NULL,NULL,NULL,NULL);
INSERT INTO public.group_classes VALUES (1,500,20);
INSERT INTO public.group_class_enrollments VALUES (1,500,100,400),(2,0,0,0);
INSERT INTO public.payments VALUES (1,2500,500,2000);

-- Additional roles and RLS are synthetic and exist only in the isolated cluster.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tulinkup_backend') THEN CREATE ROLE tulinkup_backend NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pricing_untrusted') THEN CREATE ROLE pricing_untrusted NOLOGIN; END IF;
END $$;
CREATE TABLE public.tutor_profiles (
    id integer PRIMARY KEY,
    hourly_rate numeric(10,2) CONSTRAINT tutor_profiles_hourly_rate_check CHECK (hourly_rate BETWEEN 0 AND 25)
);
INSERT INTO public.tutor_profiles VALUES (1,25);
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY backend_select ON public.platform_settings FOR SELECT TO tulinkup_backend USING (true);
CREATE POLICY backend_settings_lock ON public.platform_settings FOR UPDATE TO tulinkup_backend USING (true) WITH CHECK (false);
GRANT SELECT ON public.platform_settings TO tulinkup_backend;
-- Model the existing lock-only UPDATE privilege without adding mutable price access.
GRANT UPDATE (id) ON public.platform_settings TO tulinkup_backend;

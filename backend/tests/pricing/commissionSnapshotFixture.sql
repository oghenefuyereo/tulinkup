-- Disposable database only. This is a minimal fixture, not a production schema.
CREATE TABLE public.platform_settings (
    id integer PRIMARY KEY CHECK (id = 1),
    platform_commission_percent numeric(5,2) NOT NULL DEFAULT 20
        CONSTRAINT platform_settings_commission_check CHECK (platform_commission_percent = 20),
    tutor_revenue_percent numeric(5,2) GENERATED ALWAYS AS (100.00 - platform_commission_percent) STORED,
    free_tutoring_enabled boolean NOT NULL DEFAULT true,
    paid_tutoring_enabled boolean NOT NULL DEFAULT false,
    tutor_transfers_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE public.bookings (
    id integer PRIMARY KEY,
    hourly_rate_cents integer CHECK (hourly_rate_cents BETWEEN 0 AND 2500),
    total_price_cents integer CHECK (total_price_cents >= 0),
    platform_commission_cents integer CHECK (platform_commission_cents >= 0),
    tutor_earnings_cents integer CHECK (tutor_earnings_cents >= 0)
);
CREATE TABLE public.group_classes (
    id integer PRIMARY KEY,
    price_cents integer NOT NULL CHECK (price_cents BETWEEN 0 AND 1000),
    maximum_students integer NOT NULL CHECK (maximum_students BETWEEN 2 AND 20),
    CHECK (price_cents::bigint * maximum_students <= 10000)
);
CREATE TABLE public.group_class_enrollments (
    id integer PRIMARY KEY,
    price_cents integer CHECK (price_cents BETWEEN 0 AND 1000),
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

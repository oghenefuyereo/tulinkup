ALTER TABLE public.tutor_applications ADD COLUMN write_version INTEGER NOT NULL DEFAULT 1 CHECK (write_version > 0);
GRANT UPDATE (write_version) ON public.tutor_applications TO tulinkup_backend;

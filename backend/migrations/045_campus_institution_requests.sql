BEGIN;

CREATE TABLE public.campus_institution_requests (
  request_id UUID PRIMARY KEY,

  user_id BIGINT NOT NULL
    REFERENCES public.users(id)
    ON DELETE CASCADE,

  institution_name TEXT NOT NULL
    CHECK (
      char_length(btrim(institution_name)) BETWEEN 2 AND 180
    ),

  institution_type TEXT NOT NULL
    CHECK (
      institution_type IN ('college', 'university')
    ),

  country_code TEXT NOT NULL
    CHECK (country_code ~ '^[A-Z]{2}$'),

  official_website TEXT NOT NULL
    CHECK (
      official_website LIKE 'https://%'
      AND char_length(official_website) <= 2048
    ),

  submitted_domain TEXT NOT NULL
    CHECK (
      submitted_domain = lower(submitted_domain)
      AND char_length(submitted_domain) BETWEEN 4 AND 253
      AND submitted_domain ~ '^[a-z0-9.-]+$'
    ),

  requested_program TEXT
    CHECK (
      requested_program IS NULL
      OR char_length(btrim(requested_program))
        BETWEEN 2 AND 150
    ),

  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (
      status IN ('pending', 'approved', 'declined')
    ),

  approved_institution_id BIGINT
    REFERENCES public.campus_institutions(id),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  reviewed_at TIMESTAMPTZ,

  CHECK (
    (
      status = 'pending'
      AND reviewed_at IS NULL
      AND approved_institution_id IS NULL
    )
    OR
    (
      status = 'approved'
      AND reviewed_at IS NOT NULL
      AND approved_institution_id IS NOT NULL
    )
    OR
    (
      status = 'declined'
      AND reviewed_at IS NOT NULL
      AND approved_institution_id IS NULL
    )
  )
);

CREATE UNIQUE INDEX campus_request_pending_domain_per_user
  ON public.campus_institution_requests (
    user_id,
    submitted_domain
  )
  WHERE status = 'pending';

CREATE INDEX campus_request_user_history
  ON public.campus_institution_requests (
    user_id,
    created_at DESC
  );

CREATE INDEX campus_request_review_queue
  ON public.campus_institution_requests (
    status,
    created_at
  );

ALTER TABLE public.campus_institution_requests
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.campus_institution_requests
  FROM PUBLIC, anon, authenticated, service_role,
       tulinkup_backend;

GRANT SELECT
  ON public.campus_institution_requests
  TO tulinkup_backend;

GRANT INSERT (
  request_id,
  user_id,
  institution_name,
  institution_type,
  country_code,
  official_website,
  submitted_domain,
  requested_program
)
  ON public.campus_institution_requests
  TO tulinkup_backend;

CREATE POLICY campus_requests_backend_select
  ON public.campus_institution_requests
  FOR SELECT
  TO tulinkup_backend
  USING (TRUE);

CREATE POLICY campus_requests_backend_insert
  ON public.campus_institution_requests
  FOR INSERT
  TO tulinkup_backend
  WITH CHECK (
    status = 'pending'
    AND reviewed_at IS NULL
    AND approved_institution_id IS NULL
  );

COMMIT;

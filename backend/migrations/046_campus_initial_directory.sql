BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

INSERT INTO public.campus_institutions (
  name,
  slug,
  country_code,
  institution_type
)
VALUES
  (
    'Niagara College',
    'niagara-college',
    'CA',
    'college'
  ),
  (
    'Brigham Young University-Idaho (BYU-Idaho)',
    'byu-idaho',
    'US',
    'university'
  )
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.campus_institution_domains (
  institution_id,
  domain
)
SELECT id, 'ncstudents.niagaracollege.ca'
FROM public.campus_institutions
WHERE slug = 'niagara-college'
ON CONFLICT (domain) DO NOTHING;

INSERT INTO public.campus_institution_domains (
  institution_id,
  domain
)
SELECT id, 'byui.edu'
FROM public.campus_institutions
WHERE slug = 'byu-idaho'
ON CONFLICT (domain) DO NOTHING;

INSERT INTO public.campus_programs (
  institution_id,
  name
)
SELECT id, 'Graphic Design'
FROM public.campus_institutions
WHERE slug = 'niagara-college'
ON CONFLICT (institution_id, normalized_name)
DO NOTHING;

INSERT INTO public.campus_programs (
  institution_id,
  name
)
SELECT id, 'Software Development'
FROM public.campus_institutions
WHERE slug = 'byu-idaho'
ON CONFLICT (institution_id, normalized_name)
DO NOTHING;

COMMIT;

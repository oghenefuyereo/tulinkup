BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.campus_institutions
ADD COLUMN peer_tutoring_partner BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN
  public.campus_institutions.peer_tutoring_partner
IS
  'Enabled by authorized TuLinkUp operators only after an institutional peer tutoring partnership is established.';

COMMIT;

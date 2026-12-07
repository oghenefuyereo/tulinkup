-- Tutor application storage: sandbox development foundation.
-- Apply only after isolated database validation, within a transaction.
CREATE TABLE public.tutor_applications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tutor_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    revision INTEGER NOT NULL CHECK (revision > 0),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','information_required','superseded','resubmitted','approved','rejected','suspended','revoked')),
    questionnaire_version INTEGER NOT NULL DEFAULT 1 CHECK (questionnaire_version > 0),
    answers JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(answers) = 'object' AND octet_length(answers::text) <= 50000),
    declared BOOLEAN NOT NULL DEFAULT false,
    environment TEXT NOT NULL DEFAULT 'test' CHECK (environment = 'test'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    submitted_at TIMESTAMPTZ,
    UNIQUE (tutor_user_id, revision),
    CHECK (status = 'draft' OR (declared AND submitted_at IS NOT NULL)),
    CHECK (status NOT IN ('approved','suspended','revoked'))
);
CREATE UNIQUE INDEX tutor_applications_open_idx ON public.tutor_applications(tutor_user_id)
WHERE status IN ('draft','submitted','under_review','information_required','resubmitted');
CREATE INDEX tutor_applications_queue_idx ON public.tutor_applications(status, submitted_at);

CREATE TABLE public.tutor_application_reviews (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id BIGINT NOT NULL REFERENCES public.tutor_applications(id) ON DELETE RESTRICT,
    reviewer_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    private_notes TEXT NOT NULL DEFAULT '' CHECK (char_length(private_notes) <= 10000),
    tutor_feedback TEXT CHECK (char_length(tutor_feedback) <= 4000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tutor_application_reviews_history_idx ON public.tutor_application_reviews(application_id, id DESC);

CREATE TABLE public.tutor_application_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id BIGINT NOT NULL REFERENCES public.tutor_applications(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    event_type TEXT NOT NULL CHECK (event_type IN ('draft_created','draft_saved','submitted','review_accessed','review_started','review_note_added','information_requested','superseded','resubmitted','rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tutor_application_events_history_idx ON public.tutor_application_events(application_id, id DESC);

ALTER TABLE public.tutor_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_application_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tutor_application_events ENABLE ROW LEVEL SECURITY;

-- Fail closed: no application role access until authenticated services,
-- authorization, immutable submission handling and targeted tests are ready.
REVOKE ALL ON TABLE public.tutor_applications, public.tutor_application_reviews,
    public.tutor_application_events FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;
REVOKE ALL ON SEQUENCE public.tutor_applications_id_seq, public.tutor_application_reviews_id_seq,
    public.tutor_application_events_id_seq FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

COMMENT ON TABLE public.tutor_applications IS 'Private sandbox tutor application revisions; separate from verification and teaching approval.';
COMMENT ON TABLE public.tutor_application_reviews IS 'Private administrator review records; feedback must be explicitly selected for tutor responses.';
COMMENT ON TABLE public.tutor_application_events IS 'Application activity history; no interview answers or documents in event records.';

-- Preserve submitted content even when a review changes its status.
CREATE FUNCTION public.tutor_application_preserve_submission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF OLD.submitted_at IS NOT NULL AND (
        NEW.answers IS DISTINCT FROM OLD.answers OR
        NEW.declared IS DISTINCT FROM OLD.declared OR
        NEW.submitted_at IS DISTINCT FROM OLD.submitted_at OR
        NEW.status = 'draft'
    ) THEN
        RAISE EXCEPTION 'Submitted application content is immutable';
    END IF;
    IF NEW.tutor_user_id IS DISTINCT FROM OLD.tutor_user_id OR
       NEW.revision IS DISTINCT FROM OLD.revision OR
       NEW.questionnaire_version IS DISTINCT FROM OLD.questionnaire_version OR
       NEW.environment IS DISTINCT FROM OLD.environment THEN
        RAISE EXCEPTION 'Application identity is immutable';
    END IF;
    IF NEW.status = 'superseded' AND OLD.status NOT IN ('information_required','superseded') THEN
        RAISE EXCEPTION 'Only information-required applications may be superseded';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER tutor_application_preserve_submission
BEFORE UPDATE ON public.tutor_applications
FOR EACH ROW EXECUTE FUNCTION public.tutor_application_preserve_submission();

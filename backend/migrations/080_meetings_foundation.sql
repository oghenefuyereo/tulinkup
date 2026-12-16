BEGIN;

SET LOCAL lock_timeout = '5s';

-- =====================================================
-- 1. PERSONAL MEETING PREFERENCES
-- =====================================================

CREATE TABLE public.meeting_preferences (
    user_id BIGINT PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,

    appointments_enabled BOOLEAN NOT NULL DEFAULT FALSE,

    invitation_policy TEXT NOT NULL DEFAULT 'connections',

    time_zone TEXT NOT NULL DEFAULT 'UTC',

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT meeting_invitation_policy_check
        CHECK (
            invitation_policy IN (
                'everyone',
                'connections',
                'nobody'
            )
        ),

    CONSTRAINT meeting_time_zone_length_check
        CHECK (
            char_length(time_zone) BETWEEN 1 AND 100
        )
);

-- =====================================================
-- 2. MEETINGS
-- =====================================================

CREATE TABLE public.meeting_meetings (
    meeting_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    host_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    title TEXT NOT NULL,

    description TEXT NOT NULL DEFAULT '',

    meeting_type TEXT NOT NULL,

    meeting_mode TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'scheduled',

    starts_at TIMESTAMPTZ NOT NULL,

    ends_at TIMESTAMPTZ NOT NULL,

    max_participants INTEGER NOT NULL DEFAULT 2,

    started_at TIMESTAMPTZ,

    ended_at TIMESTAMPTZ,

    cancelled_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT meeting_title_check
        CHECK (
            char_length(btrim(title)) BETWEEN 1 AND 150
        ),

    CONSTRAINT meeting_description_check
        CHECK (char_length(description) <= 2000),

    CONSTRAINT meeting_meeting_type_check
        CHECK (
            meeting_type IN (
                'instant',
                'scheduled',
                'appointment'
            )
        ),

    CONSTRAINT meeting_meeting_mode_check
        CHECK (
            meeting_mode IN (
                'one_on_one',
                'group'
            )
        ),

    CONSTRAINT meeting_meeting_status_check
        CHECK (
            status IN (
                'scheduled',
                'live',
                'ending',
                'completed',
                'cancelled',
                'expired'
            )
        ),

    CONSTRAINT meeting_meeting_duration_check
        CHECK (
            ends_at > starts_at
            AND ends_at - starts_at <= INTERVAL '120 minutes'
        ),

    CONSTRAINT meeting_participant_capacity_check
        CHECK (
            (
                meeting_mode = 'one_on_one'
                AND max_participants = 2
            )
            OR
            (
                meeting_mode = 'group'
                AND max_participants BETWEEN 3 AND 25
            )
        ),

    CONSTRAINT meeting_started_status_check
        CHECK (
            status NOT IN ('live', 'ending', 'completed')
            OR started_at IS NOT NULL
        ),

    CONSTRAINT meeting_completed_status_check
        CHECK (
            (status = 'completed') =
            (ended_at IS NOT NULL)
        ),

    CONSTRAINT meeting_cancelled_status_check
        CHECK (
            (status = 'cancelled') =
            (cancelled_at IS NOT NULL)
        ),

    CONSTRAINT meeting_end_timestamp_check
        CHECK (
            ended_at IS NULL
            OR (
                started_at IS NOT NULL
                AND ended_at >= started_at
            )
        )
);

CREATE INDEX meeting_meetings_host_schedule_idx
    ON public.meeting_meetings (
        host_id,
        starts_at,
        meeting_id
    );

CREATE INDEX meeting_meetings_lifecycle_idx
    ON public.meeting_meetings (
        status,
        ends_at
    )
    WHERE status IN ('scheduled', 'live', 'ending');

-- =====================================================
-- 3. MEETING PARTICIPANTS
-- =====================================================

CREATE TABLE public.meeting_participants (
    meeting_id UUID NOT NULL
        REFERENCES public.meeting_meetings(meeting_id)
        ON DELETE CASCADE,

    user_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    participant_status TEXT NOT NULL DEFAULT 'invited',

    invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    responded_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (meeting_id, user_id),

    CONSTRAINT meeting_participant_status_check
        CHECK (
            participant_status IN (
                'invited',
                'accepted',
                'declined',
                'removed',
                'left'
            )
        )
);

CREATE INDEX meeting_participants_user_idx
    ON public.meeting_participants (
        user_id,
        participant_status,
        meeting_id
    );

-- The meeting host is identified by meetings.host_id.
-- Host privileges must never come from client input.

-- =====================================================
-- 4. RATE LIMITS
-- =====================================================

CREATE TABLE public.meeting_rate_limits (
    user_id BIGINT NOT NULL
        REFERENCES public.users(id) ON DELETE CASCADE,

    action TEXT NOT NULL,

    window_start TIMESTAMPTZ NOT NULL,

    request_count INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (user_id, action),

    CONSTRAINT meeting_rate_action_check
        CHECK (
            action IN (
                'read',
                'create',
                'update',
                'invite',
                'join',
                'book'
            )
        ),

    CONSTRAINT meeting_rate_count_check
        CHECK (request_count > 0)
);

-- =====================================================
-- 5. AUDIT EVENTS
-- =====================================================

CREATE TABLE public.meeting_audit_events (
    event_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    meeting_id UUID
        REFERENCES public.meeting_meetings(meeting_id)
        ON DELETE SET NULL,

    actor_id BIGINT
        REFERENCES public.users(id)
        ON DELETE SET NULL,

    event_type TEXT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT meeting_audit_event_check
        CHECK (
            event_type IN (
                'meeting_created',
                'meeting_updated',
                'meeting_started',
                'meeting_ending',
                'meeting_completed',
                'meeting_cancelled',
                'meeting_expired',
                'participant_invited',
                'participant_accepted',
                'participant_declined',
                'participant_removed',
                'participant_left',
                'access_denied'
            )
        )
);

CREATE INDEX meeting_audit_meeting_idx
    ON public.meeting_audit_events (
        meeting_id,
        created_at DESC
    );

-- =====================================================
-- 6. DATABASE SECURITY
-- =====================================================

ALTER TABLE public.meeting_preferences
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_meetings
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_participants
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_rate_limits
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.meeting_audit_events
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.meeting_preferences,
    public.meeting_meetings,
    public.meeting_participants,
    public.meeting_rate_limits,
    public.meeting_audit_events
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

REVOKE ALL ON SEQUENCE
    public.meeting_audit_events_event_id_seq
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

-- =====================================================
-- 7. GENERAL MEETING ACCOUNT ELIGIBILITY
-- =====================================================

CREATE FUNCTION public.meeting_is_eligible_user(
    p_user_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = p_user_id
          AND u.role IN ('student', 'tutor')
          AND u.account_status = 'active'
          AND u.email_verified_at IS NOT NULL
    );
$function$;

REVOKE ALL ON FUNCTION
    public.meeting_is_eligible_user(BIGINT)
FROM
    PUBLIC,
    anon,
    authenticated,
    service_role,
    tulinkup_backend;

COMMIT;

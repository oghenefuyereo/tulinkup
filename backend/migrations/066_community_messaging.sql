BEGIN;

ALTER TABLE public.conversations
ADD COLUMN conversation_type VARCHAR(20)
    NOT NULL DEFAULT 'tutoring';

ALTER TABLE public.conversations
ADD COLUMN community_peer_id BIGINT
    REFERENCES public.users(id);

ALTER TABLE public.conversations
ALTER COLUMN tutor_id DROP NOT NULL;

ALTER TABLE public.conversations
ADD CONSTRAINT conversations_valid_type_and_pair
CHECK (
    (
        conversation_type = 'tutoring'
        AND tutor_id IS NOT NULL
        AND community_peer_id IS NULL
        AND student_id <> tutor_id
    )
    OR
    (
        conversation_type = 'community'
        AND tutor_id IS NULL
        AND community_peer_id IS NOT NULL
        AND student_id < community_peer_id
    )
);

CREATE UNIQUE INDEX community_conversation_unique_pair
ON public.conversations (
    student_id,
    community_peer_id
)
WHERE conversation_type = 'community';

CREATE INDEX community_conversation_peer_idx
ON public.conversations (
    community_peer_id,
    updated_at DESC
)
WHERE conversation_type = 'community';

-- Check an active, accepted Community relationship.
CREATE FUNCTION public.community_can_message(
    p_first_id BIGINT,
    p_second_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT
        p_first_id IS NOT NULL
        AND p_second_id IS NOT NULL
        AND p_first_id <> p_second_id

        AND (
            SELECT count(*)
            FROM public.users
            WHERE id IN (p_first_id, p_second_id)
              AND role = 'student'
              AND account_status = 'active'
              AND email_verified_at IS NOT NULL
        ) = 2

        AND EXISTS (
            SELECT 1
            FROM public.student_follow_requests f
            WHERE f.status = 'accepted'
              AND (
                  (
                      f.follower_id = p_first_id
                      AND f.followed_id = p_second_id
                  )
                  OR (
                      f.follower_id = p_second_id
                      AND f.followed_id = p_first_id
                  )
              )
        )

        AND NOT EXISTS (
            SELECT 1
            FROM public.user_blocks b
            WHERE (
                b.blocker_id = p_first_id
                AND b.blocked_id = p_second_id
            )
            OR (
                b.blocker_id = p_second_id
                AND b.blocked_id = p_first_id
            )
        );
$$;

-- Use a consistent lock order with messaging and follow actions.
CREATE FUNCTION public.community_lock_message_pair(
    p_first_id BIGINT,
    p_second_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_pair TEXT;
BEGIN
    v_pair :=
        LEAST(p_first_id, p_second_id)::text ||
        ':' ||
        GREATEST(p_first_id, p_second_id)::text;

    PERFORM pg_advisory_xact_lock(
        hashtextextended('messaging:' || v_pair, 0)
    );

    PERFORM pg_advisory_xact_lock(
        hashtextextended('community-follow:' || v_pair, 0)
    );
END;
$$;

-- Prevent unauthorized Community conversation insertion.
CREATE FUNCTION public.community_guard_conversation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.conversation_type = 'community' THEN

        PERFORM public.community_lock_message_pair(
            NEW.student_id,
            NEW.community_peer_id
        );

        IF NOT public.community_can_message(
            NEW.student_id,
            NEW.community_peer_id
        ) THEN
            RAISE EXCEPTION 'Community messaging unavailable'
                USING ERRCODE = '42501';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_guard_conversation
BEFORE INSERT ON public.conversations
FOR EACH ROW
EXECUTE FUNCTION public.community_guard_conversation();

-- Community conversations may contain only their two members.
CREATE FUNCTION public.community_guard_participant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_type TEXT;
    v_first BIGINT;
    v_second BIGINT;
BEGIN
    SELECT
        conversation_type,
        student_id,
        community_peer_id
    INTO v_type, v_first, v_second
    FROM public.conversations
    WHERE id = NEW.conversation_id;

    IF v_type = 'community' THEN
        IF NEW.user_id NOT IN (v_first, v_second) THEN
            RAISE EXCEPTION 'Invalid Community participant'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_guard_participant
BEFORE INSERT ON public.conversation_participants
FOR EACH ROW
EXECUTE FUNCTION public.community_guard_participant();

-- Enforce relationship eligibility for every new Community message.
CREATE FUNCTION public.community_guard_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_type TEXT;
    v_first BIGINT;
    v_second BIGINT;
BEGIN
    SELECT
        conversation_type,
        student_id,
        community_peer_id
    INTO v_type, v_first, v_second
    FROM public.conversations
    WHERE id = NEW.conversation_id;

    IF v_type = 'community' THEN

        PERFORM public.community_lock_message_pair(
            v_first,
            v_second
        );

        IF NEW.sender_id NOT IN (v_first, v_second)
           OR NOT public.community_can_message(
               v_first,
               v_second
           )
           OR (
               SELECT count(*)
               FROM public.conversation_participants cp
               WHERE cp.conversation_id = NEW.conversation_id
                 AND cp.user_id IN (v_first, v_second)
           ) <> 2
        THEN
            RAISE EXCEPTION 'Community messaging unavailable'
                USING ERRCODE = '42501';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER community_guard_message
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.community_guard_message();

-- Create or retrieve one conversation for either direction.
CREATE FUNCTION public.community_create_conversation(
    p_actor_id BIGINT,
    p_other_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_first BIGINT;
    v_second BIGINT;
    v_conversation_id BIGINT;
    v_created BOOLEAN;
BEGIN
    IF p_actor_id IS NULL
       OR p_other_id IS NULL
       OR p_actor_id = p_other_id
    THEN
        RAISE EXCEPTION 'Invalid Community conversation'
            USING ERRCODE = '22023';
    END IF;

    v_first := LEAST(p_actor_id, p_other_id);
    v_second := GREATEST(p_actor_id, p_other_id);

    PERFORM public.community_lock_message_pair(
        v_first,
        v_second
    );

    IF NOT public.community_can_message(
        p_actor_id,
        p_other_id
    ) THEN
        RAISE EXCEPTION 'Community messaging unavailable'
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.conversations (
        student_id,
        tutor_id,
        community_peer_id,
        conversation_type
    )
    VALUES (
        v_first,
        NULL,
        v_second,
        'community'
    )

    ON CONFLICT (
        student_id,
        community_peer_id
    )
    WHERE conversation_type = 'community'
    DO NOTHING

    RETURNING id INTO v_conversation_id;

    v_created := FOUND;

    IF v_conversation_id IS NULL THEN
        SELECT id
        INTO v_conversation_id
        FROM public.conversations
        WHERE student_id = v_first
          AND community_peer_id = v_second
          AND conversation_type = 'community';
    END IF;

    IF v_conversation_id IS NULL THEN
        RAISE EXCEPTION 'Unable to resolve conversation';
    END IF;

    INSERT INTO public.conversation_participants (
        conversation_id,
        user_id
    )
    VALUES
        (v_conversation_id, v_first),
        (v_conversation_id, v_second)

    ON CONFLICT (conversation_id, user_id)
    DO NOTHING;

    RETURN jsonb_build_object(
        'conversationId', v_conversation_id::text,
        'firstUserId', v_first::text,
        'secondUserId', v_second::text,
        'created', v_created
    );
END;
$$;

REVOKE ALL ON FUNCTION
    public.community_lock_message_pair(BIGINT, BIGINT),
    public.community_guard_conversation(),
    public.community_guard_participant(),
    public.community_guard_message(),
    public.community_can_message(BIGINT, BIGINT),
    public.community_create_conversation(BIGINT, BIGINT)
FROM PUBLIC, anon, authenticated,
     service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_can_message(BIGINT, BIGINT),
    public.community_create_conversation(BIGINT, BIGINT)
TO tulinkup_backend;

COMMIT;

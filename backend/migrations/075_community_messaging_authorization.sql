BEGIN;

CREATE OR REPLACE FUNCTION public.community_can_message(
    p_first_id BIGINT,
    p_second_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    SELECT
        p_first_id IS NOT NULL
        AND p_second_id IS NOT NULL
        AND p_first_id <> p_second_id

        AND EXISTS (
            SELECT 1
            FROM public.users a
            JOIN public.users b ON b.id = p_second_id
            WHERE a.id = p_first_id
              AND a.role = b.role
              AND a.role IN ('student', 'tutor')
              AND a.account_status = 'active'
              AND b.account_status = 'active'
              AND a.email_verified_at IS NOT NULL
              AND b.email_verified_at IS NOT NULL
              AND (
                  a.role = 'student'
                  OR (
                      EXISTS (
                          SELECT 1
                          FROM public.tutor_profiles tp
                          WHERE tp.user_id = a.id
                            AND tp.approval_status = 'approved'
                      )
                      AND EXISTS (
                          SELECT 1
                          FROM public.tutor_profiles tp
                          WHERE tp.user_id = b.id
                            AND tp.approval_status = 'approved'
                      )
                  )
              )
        )
        AND EXISTS (
            SELECT 1
            FROM public.student_follow_requests f
            WHERE f.status = 'accepted'
              AND (
                  (f.follower_id = p_first_id AND f.followed_id = p_second_id)
                  OR
                  (f.follower_id = p_second_id AND f.followed_id = p_first_id)
              )
        )
        AND NOT EXISTS (
            SELECT 1
            FROM public.user_blocks b
            WHERE
                (b.blocker_id = p_first_id AND b.blocked_id = p_second_id)
                OR
                (b.blocker_id = p_second_id AND b.blocked_id = p_first_id)
        );
$fn$;

CREATE FUNCTION public.tutoring_can_message(
    p_student_id BIGINT,
    p_tutor_id BIGINT,
    p_conversation_id BIGINT,
    p_actor_id BIGINT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
    WITH matching_conversation AS (
        SELECT c.id
        FROM public.conversations c
        WHERE c.conversation_type = 'tutoring'
          AND c.student_id = p_student_id
          AND c.tutor_id = p_tutor_id
          AND (
              p_conversation_id IS NULL
              OR c.id = p_conversation_id
          )
    ),
    conversation_state AS (
        SELECT
            EXISTS (
                SELECT 1 FROM matching_conversation
            ) AS conversation_exists,
            EXISTS (
                SELECT 1
                FROM matching_conversation c
                JOIN public.messages m ON m.conversation_id = c.id
                WHERE m.sender_id = p_student_id
            ) AS student_started
    )
    SELECT COALESCE(
        p_student_id IS NOT NULL
        AND p_tutor_id IS NOT NULL
        AND p_student_id <> p_tutor_id
        AND p_actor_id IN (p_student_id, p_tutor_id)
        AND (
            p_conversation_id IS NULL
            OR state.conversation_exists
        )
        AND EXISTS (
            SELECT 1
            FROM public.users s
            JOIN public.users t ON t.id = p_tutor_id
            JOIN public.tutor_profiles tp ON tp.user_id = t.id
            WHERE s.id = p_student_id
              AND s.role = 'student'
              AND t.role = 'tutor'
              AND s.account_status = 'active'
              AND t.account_status = 'active'
              AND s.email_verified_at IS NOT NULL
              AND t.email_verified_at IS NOT NULL
              AND tp.approval_status = 'approved'
        )
        AND NOT EXISTS (
            SELECT 1
            FROM public.user_blocks ub
            WHERE
                (ub.blocker_id = p_student_id AND ub.blocked_id = p_tutor_id)
                OR
                (ub.blocker_id = p_tutor_id AND ub.blocked_id = p_student_id)
        )
        AND EXISTS (
            SELECT 1
            FROM public.bookings b
            WHERE b.student_id = p_student_id
              AND b.tutor_id = p_tutor_id
              AND (
                  b.status = 'accepted'
                  OR (
                      b.status = 'completed'
                      AND state.student_started
                  )
              )
        )
        AND (
            p_actor_id = p_student_id
            OR (
                p_conversation_id IS NOT NULL
                AND state.student_started
            )
        ),
        FALSE
    )
    FROM conversation_state state;
$fn$;

CREATE FUNCTION public.tutoring_assert_message_write(
    p_student_id BIGINT,
    p_tutor_id BIGINT,
    p_conversation_id BIGINT,
    p_actor_id BIGINT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
    v_student_started BOOLEAN;
BEGIN
    PERFORM public.community_lock_message_pair(
        p_student_id, p_tutor_id
    );

    PERFORM s.id
    FROM public.users s
    JOIN public.users t ON t.id = p_tutor_id
    JOIN public.tutor_profiles tp ON tp.user_id = t.id
    WHERE s.id = p_student_id
      AND s.role = 'student'
      AND t.role = 'tutor'
      AND s.account_status = 'active'
      AND t.account_status = 'active'
      AND s.email_verified_at IS NOT NULL
      AND t.email_verified_at IS NOT NULL
      AND tp.approval_status = 'approved'
    FOR SHARE OF s, t, tp;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Messaging unavailable'
            USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.conversations c
        JOIN public.messages m ON m.conversation_id = c.id
        WHERE c.conversation_type = 'tutoring'
          AND c.student_id = p_student_id
          AND c.tutor_id = p_tutor_id
          AND m.sender_id = p_student_id
          AND (
              p_conversation_id IS NULL
              OR c.id = p_conversation_id
          )
    )
    INTO v_student_started;

    PERFORM b.id
    FROM public.bookings b
    WHERE b.student_id = p_student_id
      AND b.tutor_id = p_tutor_id
      AND (
          b.status = 'accepted'
          OR (
              b.status = 'completed'
              AND v_student_started
          )
      )
    ORDER BY b.id
    LIMIT 1
    FOR SHARE OF b;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'An accepted tutoring appointment is required'
            USING ERRCODE = '42501';
    END IF;

    IF NOT public.tutoring_can_message(
        p_student_id, p_tutor_id,
        p_conversation_id, p_actor_id
    ) THEN
        RAISE EXCEPTION 'Tutoring messaging unavailable'
            USING ERRCODE = '42501';
    END IF;
END;
$fn$;

CREATE FUNCTION public.tutoring_guard_conversation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
BEGIN
    IF NEW.conversation_type = 'tutoring' THEN
        PERFORM public.tutoring_assert_message_write(
            NEW.student_id,
            NEW.tutor_id,
            NULL,
            NEW.student_id
        );
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE TRIGGER tutoring_guard_conversation
BEFORE INSERT ON public.conversations
FOR EACH ROW
EXECUTE FUNCTION public.tutoring_guard_conversation();

CREATE FUNCTION public.tutoring_guard_participant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
    v_type TEXT;
    v_student_id BIGINT;
    v_tutor_id BIGINT;
BEGIN
    SELECT conversation_type, student_id, tutor_id
    INTO v_type, v_student_id, v_tutor_id
    FROM public.conversations
    WHERE id = NEW.conversation_id;

    IF v_type = 'tutoring'
       AND NEW.user_id NOT IN (v_student_id, v_tutor_id)
    THEN
        RAISE EXCEPTION 'Invalid tutoring participant'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE TRIGGER tutoring_guard_participant
BEFORE INSERT ON public.conversation_participants
FOR EACH ROW
EXECUTE FUNCTION public.tutoring_guard_participant();

CREATE FUNCTION public.tutoring_guard_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
    v_type TEXT;
    v_student_id BIGINT;
    v_tutor_id BIGINT;
BEGIN
    SELECT conversation_type, student_id, tutor_id
    INTO v_type, v_student_id, v_tutor_id
    FROM public.conversations
    WHERE id = NEW.conversation_id;

    IF v_type = 'tutoring' THEN
        PERFORM public.tutoring_assert_message_write(
            v_student_id,
            v_tutor_id,
            NEW.conversation_id,
            NEW.sender_id
        );

        IF (
            SELECT COUNT(*)
            FROM public.conversation_participants cp
            WHERE cp.conversation_id = NEW.conversation_id
              AND cp.user_id IN (v_student_id, v_tutor_id)
        ) <> 2 THEN
            RAISE EXCEPTION 'Invalid conversation membership'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    RETURN NEW;
END;
$fn$;

CREATE TRIGGER tutoring_guard_message
BEFORE INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.tutoring_guard_message();

REVOKE ALL ON FUNCTION
    public.community_can_message(BIGINT, BIGINT),
    public.tutoring_can_message(BIGINT, BIGINT, BIGINT, BIGINT),
    public.tutoring_assert_message_write(BIGINT, BIGINT, BIGINT, BIGINT),
    public.tutoring_guard_conversation(),
    public.tutoring_guard_participant(),
    public.tutoring_guard_message()
FROM PUBLIC, anon, authenticated, service_role, tulinkup_backend;

GRANT EXECUTE ON FUNCTION
    public.community_can_message(BIGINT, BIGINT),
    public.tutoring_can_message(BIGINT, BIGINT, BIGINT, BIGINT)
TO tulinkup_backend;

COMMIT;

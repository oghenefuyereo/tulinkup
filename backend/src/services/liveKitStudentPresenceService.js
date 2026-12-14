"use strict";

const {
  ParticipantInfo_State
} = require("livekit-server-sdk");

const {
  hasValidPrivatePayment,
  hasValidGroupPricing,
  hasValidGroupPayment
} = require("../utils/sessionPaymentEligibility");

const {
  studentPresenceService
} = require("./studentPresenceService");

function eligiblePayment(row) {
  if (row.session_type === "one_on_one") {
    return hasValidPrivatePayment(row.classroom);
  }

  return row.session_type === "group" &&
    hasValidGroupPricing(row.classroom) &&
    hasValidGroupPayment(
      row.enrollment,
      row.classroom
    );
}

function validStudentId(value) {
  return typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n;
}

function createLiveKitStudentPresenceService({
  database,
  presence = studentPresenceService,
  paymentEligible = eligiblePayment
}) {
  const trackedRooms = new Map();

  function clearRoom(roomName) {
    presence.finishRoom(roomName);
    trackedRooms.delete(roomName);
  }

  async function reconcileRoom(roomName, participants) {
    const candidates = new Map();

    for (const participant of participants) {
      if (
        validStudentId(participant.identity) &&
        participant.state === ParticipantInfo_State.ACTIVE &&
        typeof participant.sid === "string" &&
        participant.sid.trim() &&
        participant.sid.length <= 256
      ) {
        candidates.set(
          participant.identity,
          participant.sid
        );
      }
    }

    if (!candidates.size) {
      clearRoom(roomName);
      return 0;
    }

    try {
      const { rows } = await database.query(
        `WITH eligible_rooms AS (
           SELECT s.session_type,
                  s.booking_id,
                  s.group_class_id
           FROM public.live_sessions s

           LEFT JOIN public.bookings b
             ON s.session_type = 'one_on_one'
             AND b.id = s.booking_id
             AND b.status = 'accepted'

           LEFT JOIN public.group_classes g
             ON s.session_type = 'group'
             AND g.id = s.group_class_id
             AND g.status = 'live'

           JOIN public.users t
             ON t.id = COALESCE(b.tutor_id, g.tutor_id)

           JOIN public.tutor_profiles tp
             ON tp.user_id = t.id

           WHERE s.room_name = $1
             AND s.status = 'live'
             AND s.started_at IS NOT NULL
             AND s.ended_at IS NULL
             AND t.role = 'tutor'
             AND t.account_status = 'active'
             AND tp.approval_status = 'approved'
         )

         SELECT u.id AS student_id,
                r.session_type,
                to_jsonb(b) AS classroom,
                NULL::jsonb AS enrollment

         FROM eligible_rooms r
         JOIN public.bookings b
           ON r.session_type = 'one_on_one'
           AND b.id = r.booking_id
           AND b.status = 'accepted'

         JOIN public.users u
           ON u.id = b.student_id

         WHERE u.id = ANY($2::bigint[])
           AND u.role = 'student'
           AND u.account_status = 'active'

         UNION ALL

         SELECT u.id AS student_id,
                r.session_type,
                to_jsonb(g) AS classroom,
                to_jsonb(e) AS enrollment

         FROM eligible_rooms r
         JOIN public.group_classes g
           ON r.session_type = 'group'
           AND g.id = r.group_class_id
           AND g.status = 'live'

         JOIN public.group_class_enrollments e
           ON e.class_id = g.id
           AND e.enrollment_status = 'confirmed'

         JOIN public.users u
           ON u.id = e.student_id

         WHERE u.id = ANY($2::bigint[])
           AND u.role = 'student'
           AND u.account_status = 'active'`,
        [roomName, [...candidates.keys()]]
      );

      const next = new Map();

      for (const row of rows) {
        const id = String(row.student_id);

        if (
          candidates.has(id) &&
          paymentEligible(row)
        ) {
          next.set(id, candidates.get(id));
        }
      }

      const previous =
        trackedRooms.get(roomName) || new Map();

      for (const [id, sid] of next) {
        presence.replaceRoomSession(id, roomName, sid);
      }

      for (const [id, sid] of previous) {
        if (!next.has(id)) {
          presence.leaveSession(id, roomName, sid);
        }
      }

      if (next.size) {
        trackedRooms.set(roomName, next);
      } else {
        clearRoom(roomName);
      }

      return next.size;
    } catch (error) {
      clearRoom(roomName);
      throw error;
    }
  }

  return Object.freeze({
    reconcileRoom,
    clearRoom
  });
}

module.exports = {
  createLiveKitStudentPresenceService
};

"use strict";

const {
  ParticipantInfo_State
} = require("livekit-server-sdk");

const {
  tutorPresenceService
} = require("./tutorPresenceService");

const PRESENCE_EVENTS = new Set([
  "participant_joined",
  "participant_left",
  "room_finished"
]);

function validRoomName(value) {
  return (
    typeof value === "string" &&
    value.startsWith("tulinkup-") &&
    value.length <= 100
  );
}

function createLiveKitPresenceService({
  database,
  roomService,
  presence = tutorPresenceService,
  studentRoomPresence = null
}) {
  if (!database || !roomService) {
    throw new TypeError(
      "Database and LiveKit room service are required."
    );
  }

  const pendingRooms = new Map();
  const trackedRooms = new Set();

  function clearRoom(roomName) {
    presence.finishRoom(roomName);
    studentRoomPresence?.clearRoom(roomName);
    trackedRooms.delete(roomName);
  }

  async function loadEligibleRoom(roomName) {
    const { rows } = await database.query(
      `SELECT
         s.room_name,
         u.id AS tutor_id
       FROM public.live_sessions s
       LEFT JOIN public.bookings b
         ON s.session_type = 'one_on_one'
         AND b.id = s.booking_id
         AND b.status = 'accepted'
       LEFT JOIN public.group_classes g
         ON s.session_type = 'group'
         AND g.id = s.group_class_id
         AND g.status = 'live'
       JOIN public.users u
         ON u.id = COALESCE(b.tutor_id, g.tutor_id)
       JOIN public.tutor_profiles tp
         ON tp.user_id = u.id
       WHERE s.room_name = $1
         AND s.status = 'live'
         AND s.started_at IS NOT NULL
         AND s.ended_at IS NULL
         AND u.role = 'tutor'
         AND u.account_status = 'active'
         AND tp.approval_status = 'approved'`,
      [roomName]
    );

    return rows.length === 1 ? rows[0] : null;
  }

  async function reconcileRoom(roomName) {
    if (!validRoomName(roomName)) return;

    const record = await loadEligibleRoom(roomName);

    if (!record) {
      clearRoom(roomName);
      return;
    }

    const rooms = await roomService.listRooms([
      roomName
    ]);

    const room = rooms.find(
      item => item.name === roomName
    );

    if (!room) {
      clearRoom(roomName);
      return;
    }

    const participants =
      await roomService.listParticipants(roomName);

    const tutorId = String(record.tutor_id);

    const tutor = participants.find(
      participant =>
        participant.identity === tutorId &&
        typeof participant.sid === "string" &&
        participant.sid.length > 0 &&
        participant.state === ParticipantInfo_State.ACTIVE
    );

    // Recheck eligibility after the external request.
    const current = await loadEligibleRoom(roomName);

    if (
      !current ||
      String(current.tutor_id) !== tutorId
    ) {
      clearRoom(roomName);
      return;
    }

    // Replace only this room's participation.
    // Other active classrooms remain untouched.
    if (tutor) {
      presence.replaceRoomSession(
        tutorId,
        roomName,
        tutor.sid
      );

    } else {
      presence.finishRoom(roomName);
    }

    let studentCount = 0;

    if (studentRoomPresence) {
      try {
        studentCount = await studentRoomPresence.reconcileRoom(
          roomName,
          participants
        );
      } catch {
        // Student verification failure must not interrupt
        // the independently verified tutor status.
        studentRoomPresence.clearRoom(roomName);
        console.warn("Student classroom presence verification failed.");
      }
    }

    if (tutor || studentCount > 0) {
      trackedRooms.add(roomName);
    } else {
      trackedRooms.delete(roomName);
    }
  }

  function synchronizeRoom(roomName) {
    if (!validRoomName(roomName)) {
      return Promise.resolve();
    }

    // Serialize reconciliation for each room.
    const previous =
      pendingRooms.get(roomName) ||
      Promise.resolve();

    const current = previous
      .catch(() => {})
      .then(async () => {
        try {
          await reconcileRoom(roomName);
        } catch (error) {
          clearRoom(roomName);
          throw error;
        }
      });

    pendingRooms.set(roomName, current);

    return current.finally(() => {
      if (pendingRooms.get(roomName) === current) {
        pendingRooms.delete(roomName);
      }
    });
  }

  async function reconcileAllRooms() {
    let rows;

    try {
      ({ rows } = await database.query(
      `SELECT DISTINCT room_name
       FROM public.live_sessions
       WHERE status = 'live'
         AND started_at IS NOT NULL
         AND ended_at IS NULL
         AND room_name IS NOT NULL`
      ));
    } catch (error) {
      // Recheck previously tracked rooms through the same
      // serialized reconciliation path.
      await Promise.allSettled(
        [...trackedRooms].map(synchronizeRoom)
      );

      throw error;
    }

    const rooms = new Set(trackedRooms);

    for (const row of rows) {
      if (validRoomName(row.room_name)) {
        rooms.add(row.room_name);
      }
    }

    let checked = 0;
    let failed = 0;

    // Process sequentially to limit external API traffic.
    for (const roomName of rooms) {
      try {
        await synchronizeRoom(roomName);
        checked++;
      } catch {
        // Failure cleanup occurs inside the serialized operation.
        failed++;
      }
    }

    return { checked, failed };
  }

  async function handleVerifiedEvent(event) {
    if (
      !event ||
      !PRESENCE_EVENTS.has(event.event) ||
      !validRoomName(event.room?.name)
    ) {
      return;
    }

    // Webhooks trigger reconciliation rather than
    // directly assigning a tutor's presence status.
    await synchronizeRoom(event.room.name);
  }

  return Object.freeze({
    synchronizeRoom,
    reconcileAllRooms,
    handleVerifiedEvent
  });
}

module.exports = {
  createLiveKitPresenceService
};

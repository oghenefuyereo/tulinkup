"use strict";

const { validId } = require("./campusDirectoryService");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function campusRoomNamespace() {
  const value = process.env.CAMPUS_CLASSROOM_ROOM_NAMESPACE;

  return typeof value === "string" &&
    /^[a-z][a-z0-9-]{2,30}$/.test(value)
    ? value
    : null;
}

function classroomEnabled() {
  return process.env.CAMPUS_MEMBERSHIP_ENABLED === "true" &&
    process.env.CAMPUS_VOLUNTEER_ENABLED === "true" &&
    process.env.CAMPUS_VOLUNTEER_CLASSROOM_ENABLED === "true";
}

function campusRoomName(id, namespace = campusRoomNamespace()) {
  if (
    !namespace ||
    !/^[a-z][a-z0-9-]{2,30}$/.test(namespace) ||
    !UUID.test(id)
  ) {
    throw Object.assign(
      new Error("Campus classroom configuration unavailable."),
      { status: 503 }
    );
  }

  return `campus-volunteer-${namespace}-${id}`;
}

function bookingFromRoom(name, namespace) {
  if (!namespace || typeof name !== "string") return null;

  const prefix = `campus-volunteer-${namespace}-`;

  if (!name.startsWith(prefix)) return null;

  const id = name.slice(prefix.length);

  return UUID.test(id) ? id : null;
}

function createCampusClassroomLifecycle({
  database,
  livekit,
  namespace = campusRoomNamespace(),
  enabled = classroomEnabled
}) {
  function roomService() {
    return (livekit || require("../config/livekit")).roomService;
  }

  async function reconcile(id, action) {
    const { rows } = await database.query(
      `SELECT public.campus_classroom_reconcile(
         $1::uuid, $2::text, $3::boolean
       ) AS result`,
      [id, action, !enabled()]
    );

    const data = rows[0]?.result;

    if (
      !data ||
      data.roomName !== `campus-volunteer-${id}` ||
      !Array.isArray(data.participantIds) ||
      typeof data.shouldClose !== "boolean"
    ) {
      throw new Error("Invalid classroom cleanup response.");
    }

    return data;
  }

  async function closeRoom(id, participantIds) {
    const name = campusRoomName(id, namespace);
    const service = roomService();

    const rooms = await service.listRooms([name]);

    if (!rooms.some(room => room.name === name)) {
      return;
    }

    // Attempt participant token revocation before deleting
    // the room. Cloud support depends on provider behavior.
    const cutoff = BigInt(Math.floor(Date.now() / 1000) + 1);

    for (const identity of participantIds) {
      if (!validId(identity)) continue;

      try {
        await service.removeParticipant(name, String(identity), {
          revokeTokenTs: cutoff
        });
      } catch {
        console.warn("Campus participant removal needs reconciliation.");
      }
    }

    try {
      await service.deleteRoom(name);
    } catch (error) {
      const remaining = await service.listRooms([name]);

      if (remaining.some(room => room.name === name)) {
        throw error;
      }
    }
  }

  async function closeBooking(id) {
    if (!UUID.test(id)) {
      throw new Error("Invalid Campus booking ID.");
    }

    const data = await reconcile(id, "prepare");

    if (!data.shouldClose) return false;

    await closeRoom(id, data.participantIds);

    if (data.classroomStatus === "ending") {
      await reconcile(id, "finish");
    }

    return true;
  }

  async function runCleanup() {
    if (!namespace) return;

    const { rows } = await database.query(
      `SELECT booking_id
       FROM public.campus_classroom_cleanup_candidates(
         $1::boolean
       )`,
      [!enabled()]
    );

    const ids = new Set(
      rows.map(row => row.booking_id).filter(id => UUID.test(id))
    );

    // Detect recreated rooms only within this deployment.
    try {
      const rooms = await roomService().listRooms();

      for (const room of rooms) {
        const id = bookingFromRoom(room.name, namespace);

        if (id) ids.add(id);
      }
    } catch {
      console.warn("Campus video room inventory unavailable.");
    }

    for (const id of ids) {
      try {
        await closeBooking(id);
      } catch {
        console.error("Campus classroom cleanup will be retried.");
      }
    }
  }

  async function guardVerifiedEvent(event) {
    const name = event.room?.name;
    const id = bookingFromRoom(name, namespace);

    if (!id || event.event !== "participant_joined") {
      return;
    }

    const identity = event.participant?.identity;

    if (typeof identity !== "string" || !identity) {
      return;
    }

    let allowed = false;

    if (enabled() && validId(identity)) {
      try {
        const { rows } = await database.query(
          `SELECT public.campus_volunteer_classroom_action(
             $1::uuid, $2::bigint, 'status'
           ) AS result`,
          [id, identity]
        );

        const data = rows[0]?.result;

        allowed =
          data?.bookingId === id &&
          data?.classroomStatus === "live" &&
          data?.canJoin === true;
      } catch {
        // Fail closed if access cannot be confirmed.
        allowed = false;
      }
    }

    if (allowed) return true;

    // Remove unauthorized or outdated connections.
    const service = roomService();

    try {
      await service.removeParticipant(name, identity, {
        revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1)
      });
    } catch (error) {
      const rooms = await service.listRooms([name]);

      if (rooms.some(room => room.name === name)) {
        const participants = await service.listParticipants(name);

        if (participants.some(p => p.identity === identity)) {
          throw error;
        }
      }
    }

    // End the classroom if the booking itself is no longer eligible.
    await closeBooking(id);
  }

  return {
    closeBooking,
    runCleanup,
    guardVerifiedEvent
  };
}

module.exports = {
  campusRoomNamespace,
  campusRoomName,
  bookingFromRoom,
  classroomEnabled,
  createCampusClassroomLifecycle
};

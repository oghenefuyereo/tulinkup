"use strict";

const { validId } = require("./campusDirectoryService");

const {
  campusRoomNamespace,
  campusRoomName,
  createCampusClassroomLifecycle
} = require("./campusClassroomLifecycle");


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validate(actorId, bookingId) {
  const actor = validId(actorId);

  if (!actor) {
    throw fault("Student account required.", 403);
  }

  if (typeof bookingId !== "string" || !UUID.test(bookingId)) {
    throw fault("Invalid classroom ID.");
  }

  return {
    actor,
    bookingId: bookingId.toLowerCase()
  };
}

function mapDatabaseError(error) {
  const errors = {
    CV001: [403, "Campus classroom access is unavailable."],
    CV002: [400, "Invalid classroom request."],
    CV003: [409, "The classroom is not currently available."],
    CV005: [404, "Campus classroom not found."]
  };

  if (Object.hasOwn(errors, error.code)) {
    const [status, message] = errors[error.code];
    return fault(message, status);
  }

  return error;
}

function publicClassroom(data) {
  return {
    bookingId: data.bookingId,
    bookingStatus: data.bookingStatus,
    classroomStatus: data.classroomStatus,
    participantRole: data.participantRole,
    topicName: data.topicName,
    startsAt: data.startsAt,
    endsAt: data.endsAt,
    startedAt: data.startedAt,
    endedAt: data.endedAt,
    freeOfCharge: true,
    canStart: data.canStart === true,
    canJoin: data.canJoin === true,
    canEnd: data.canEnd === true
  };
}

function createCampusVolunteerClassroomService({
  database,
  livekit,
  namespace = campusRoomNamespace()
}) {
  const lifecycle = createCampusClassroomLifecycle({
    database,
    livekit,
    namespace
  });

  function provider() {
    return livekit || require("../config/livekit");
  }

  async function execute(client, actor, bookingId, action) {
    let result;

    try {
      result = await client.query(
        `SELECT public.campus_volunteer_classroom_action(
           $1::uuid, $2::bigint, $3::text
         ) AS result`,
        [bookingId, actor, action]
      );
    } catch (error) {
      throw mapDatabaseError(error);
    }

    const data = result.rows[0]?.result;

    if (
      !data ||
      data.bookingId !== bookingId ||
      data.roomName !== `campus-volunteer-${bookingId}`
    ) {
      throw fault("Unable to verify classroom information.", 503);
    }

    return data;
  }

  async function readStatus(actorId, id) {
    const { actor, bookingId } = validate(actorId, id);

    const data = await execute(
      database, actor, bookingId, "status"
    );

    return {
      classroom: publicClassroom(data)
    };
  }

  async function ensureRoom(roomService, roomName) {
    const rooms = await roomService.listRooms([roomName]);

    if (!rooms.some(room => room.name === roomName)) {
      await roomService.createRoom({
        name: roomName,
        emptyTimeout: 60,
        maxParticipants: 2
      });
    }
  }

  async function connect(actor, bookingId, action) {
    const providerRoomName = campusRoomName(
      bookingId, namespace
    );

    const client = await database.connect();

    try {
      await client.query("BEGIN");

      const data = await execute(
        client, actor, bookingId, action
      );

      let token;
      let url;

      try {
        const config = provider();

        await ensureRoom(
          config.roomService,
          providerRoomName
        );

        token = await config.generateLiveKitToken({
          roomName: providerRoomName,
          userId: actor,
          fullName: data.participantName
        });

        url = config.LIVEKIT_URL;

        if (typeof token !== "string" || !token || !url) {
          throw new Error("Invalid LiveKit response.");
        }
      } catch {
        throw fault("The video classroom is unavailable.", 503);
      }

      // Recheck access using the database clock.
      const confirmed = await execute(
        client, actor, bookingId, "status"
      );

      if (
        confirmed.classroomStatus !== "live" ||
        confirmed.canJoin !== true
      ) {
        throw fault("Classroom access is unavailable.", 409);
      }

      await client.query("COMMIT");

      return {
        classroom: publicClassroom(confirmed),
        connection: { url, token }
      };

    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function end(actor, bookingId) {
    const data = await execute(
      database, actor, bookingId, "begin_end"
    );

    if (data.classroomStatus === "ended") {
      return {
        classroom: publicClassroom(data)
      };
    }

    try {
      await lifecycle.closeBooking(bookingId);
    } catch {
      // Keep the classroom in the ending state.
      // This blocks new tokens and permits another closure attempt.
      throw fault("Unable to close the video room. Please retry.", 503);
    }

    const completed = await execute(
      database, actor, bookingId, "finish_end"
    );

    if (completed.classroomStatus !== "ended") {
      throw fault("Unable to confirm classroom closure.", 503);
    }

    return {
      classroom: publicClassroom(completed)
    };
  }

  async function perform(actorId, id, action, input) {
    const { actor, bookingId } = validate(actorId, id);

    if (
      !["start", "join", "end"].includes(action) ||
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== 0
    ) {
      throw fault("Invalid classroom request.");
    }

    if (action === "end") {
      return end(actor, bookingId);
    }

    return connect(actor, bookingId, action);
  }

  return {
    readStatus,
    perform
  };
}

module.exports = {
  createCampusVolunteerClassroomService
};

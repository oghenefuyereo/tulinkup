"use strict";

const {
  createTutorPresenceService
} = require("./tutorPresenceService");

const STUDENT_PRESENCE = Object.freeze({
  ONLINE: "online",
  OFFLINE: "offline",
  IN_SESSION: "in_session"
});

function studentStatus(status) {
  return status === "appointment"
    ? STUDENT_PRESENCE.OFFLINE
    : status;
}

function createStudentPresenceService(options = {}) {
  // Separate instance: never share students' records
  // with the public tutor presence registry.
  const engine = createTutorPresenceService(options);

  return Object.freeze({
    getPresence(userId) {
      return studentStatus(engine.getPresence(userId));
    },

    getBatchPresence(userIds) {
      return Object.fromEntries(
        Object.entries(engine.getBatchPresence(userIds))
          .map(([id, status]) => [id, studentStatus(status)])
      );
    },

    connectSocket(userId, socketId) {
      return studentStatus(
        engine.connectSocket(userId, socketId)
      );
    },

    disconnectSocket(userId, socketId, options) {
      return studentStatus(
        engine.disconnectSocket(userId, socketId, options)
      );
    },

    replaceRoomSession(userId, roomId, participantId) {
      return studentStatus(
        engine.replaceRoomSession(
          userId, roomId, participantId
        )
      );
    },

    leaveSession(userId, roomId, participantId) {
      return studentStatus(
        engine.leaveSession(
          userId, roomId, participantId
        )
      );
    },

    finishRoom(roomId) {
      engine.finishRoom(roomId);
    },

    revokeStudent(userId) {
      return studentStatus(engine.revokeTutor(userId));
    },

    subscribe(listener) {
      if (typeof listener !== "function") {
        throw new TypeError("Invalid presence listener.");
      }

      return engine.subscribe(event => {
        listener(Object.freeze({
          studentId: event.tutorId,
          presenceStatus: studentStatus(event.presenceStatus)
        }));
      });
    },

    dispose() {
      engine.dispose();
    }
  });
}

const studentPresenceService =
  createStudentPresenceService();

module.exports = {
  STUDENT_PRESENCE,
  createStudentPresenceService,
  studentPresenceService
};

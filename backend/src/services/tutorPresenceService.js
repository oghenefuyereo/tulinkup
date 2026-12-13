"use strict";

// Tutor presence is temporary, server-controlled state.
// It is independent of scheduled availability and attendance.

const PRESENCE = Object.freeze({
  ONLINE: "online",
  APPOINTMENT: "appointment",
  IN_SESSION: "in_session",
});

function validateTutorId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    throw new TypeError("Invalid tutor ID.");
  }

  if (
    typeof value === "number" &&
    (!Number.isSafeInteger(value) || value <= 0)
  ) {
    throw new TypeError("Invalid tutor ID.");
  }

  const id = String(value);

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    throw new TypeError("Invalid tutor ID.");
  }

  return id;
}

function validateKey(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 256
  ) {
    throw new TypeError("Invalid presence identifier.");
  }

  return value;
}

function createTutorPresenceService({
  disconnectGraceMs = 5000,
  schedule = setTimeout,
  cancel = clearTimeout,
  onListenerError = () => {},
} = {}) {
  if (
    !Number.isSafeInteger(disconnectGraceMs) ||
    disconnectGraceMs < 0 ||
    disconnectGraceMs > 60000
  ) {
    throw new TypeError("Invalid disconnect grace period.");
  }

  const records = new Map();
  const listeners = new Set();

  function getRecord(id) {
    if (!records.has(id)) {
      records.set(id, {
        sockets: new Set(),
        rooms: new Map(),
        timer: null,
        status: PRESENCE.APPOINTMENT,
      });
    }

    return records.get(id);
  }

  function calculateStatus(record) {
    if (record.rooms.size > 0) {
      return PRESENCE.IN_SESSION;
    }

    if (
      record.sockets.size > 0 ||
      record.timer !== null
    ) {
      return PRESENCE.ONLINE;
    }

    return PRESENCE.APPOINTMENT;
  }

  function publish(id, record) {
    const next = calculateStatus(record);
    const previous = record.status;

    record.status = next;

    if (
      record.sockets.size === 0 &&
      record.rooms.size === 0 &&
      record.timer === null
    ) {
      records.delete(id);
    }

    if (previous === next) {
      return next;
    }

    const event = Object.freeze({
      tutorId: id,
      presenceStatus: next,
    });

    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch (error) {
        try {
          onListenerError(error);
        } catch {
          // A subscriber must not interrupt presence.
        }
      }
    }

    return next;
  }

  function clearGrace(record) {
    if (record.timer !== null) {
      cancel(record.timer);
      record.timer = null;
    }
  }

  function getPresence(tutorId) {
    const id = validateTutorId(tutorId);

    return records.get(id)?.status ??
      PRESENCE.APPOINTMENT;
  }

  function getBatchPresence(tutorIds) {
    if (!Array.isArray(tutorIds)) {
      throw new TypeError("Expected tutor ID array.");
    }

    return Object.fromEntries(
      tutorIds.map((value) => {
        const id = validateTutorId(value);
        return [id, getPresence(id)];
      })
    );
  }

  function connectSocket(tutorId, socketId) {
    const id = validateTutorId(tutorId);
    const key = validateKey(socketId);
    const record = getRecord(id);

    clearGrace(record);
    record.sockets.add(key);

    return publish(id, record);
  }

  function disconnectSocket(
    tutorId,
    socketId,
    { immediate = false } = {}
  ) {
    const id = validateTutorId(tutorId);
    const key = validateKey(socketId);
    const record = records.get(id);

    if (!record) {
      return PRESENCE.APPOINTMENT;
    }

    if (!record.sockets.delete(key)) {
      return record.status;
    }

    if (record.sockets.size === 0) {
      clearGrace(record);

      if (!immediate && disconnectGraceMs > 0) {
        const timer = schedule(() => {
          if (
            records.get(id) !== record ||
            record.timer !== timer
          ) {
            return;
          }

          record.timer = null;
          publish(id, record);
        }, disconnectGraceMs);

        record.timer = timer;
        timer?.unref?.();
      }
    }

    return publish(id, record);
  }

  // Call only with verified classroom participation.
  function joinSession(
    tutorId,
    roomId,
    participantId
  ) {
    const id = validateTutorId(tutorId);
    const room = validateKey(roomId);
    const participant = validateKey(participantId);
    const record = getRecord(id);

    if (!record.rooms.has(room)) {
      record.rooms.set(room, new Set());
    }

    record.rooms.get(room).add(participant);

    return publish(id, record);
  }

  function leaveSession(
    tutorId,
    roomId,
    participantId
  ) {
    const id = validateTutorId(tutorId);
    const room = validateKey(roomId);
    const participant = validateKey(participantId);
    const record = records.get(id);

    if (!record) {
      return PRESENCE.APPOINTMENT;
    }

    const participants = record.rooms.get(room);

    if (participants) {
      participants.delete(participant);

      if (participants.size === 0) {
        record.rooms.delete(room);
      }
    }

    return publish(id, record);
  }

  // Replace membership in one room without affecting other rooms.
  function replaceRoomSession(tutorId, roomId, participantId) {
    const id = validateTutorId(tutorId);
    const room = validateKey(roomId);
    const participant = validateKey(participantId);
    const record = getRecord(id);

    record.rooms.set(room, new Set([participant]));

    return publish(id, record);
  }

  function finishRoom(roomId) {
    const room = validateKey(roomId);

    for (const [id, record] of [...records]) {
      if (record.rooms.delete(room)) {
        publish(id, record);
      }
    }
  }

  // Replace classroom membership using a verified
  // authoritative snapshot during reconciliation.
  function replaceSessions(tutorId, sessions) {
    const id = validateTutorId(tutorId);

    if (!Array.isArray(sessions)) {
      throw new TypeError("Expected session array.");
    }

    const rooms = new Map();

    for (const session of sessions) {
      const room = validateKey(session.roomId);
      const participant = validateKey(
        session.participantId
      );

      if (!rooms.has(room)) {
        rooms.set(room, new Set());
      }

      rooms.get(room).add(participant);
    }

    const record = getRecord(id);
    record.rooms = rooms;

    return publish(id, record);
  }

  function revokeTutor(tutorId) {
    const id = validateTutorId(tutorId);
    const record = records.get(id);

    if (!record) {
      return PRESENCE.APPOINTMENT;
    }

    clearGrace(record);
    record.sockets.clear();
    record.rooms.clear();

    return publish(id, record);
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      throw new TypeError("Invalid presence listener.");
    }

    listeners.add(listener);

    return () => listeners.delete(listener);
  }

  function dispose() {
    for (const record of records.values()) {
      clearGrace(record);
    }

    records.clear();
    listeners.clear();
  }

  return Object.freeze({
    getPresence,
    getBatchPresence,
    connectSocket,
    disconnectSocket,
    joinSession,
    leaveSession,
    finishRoom,
    replaceRoomSession,
    replaceSessions,
    revokeTutor,
    subscribe,
    dispose,
  });
}

const tutorPresenceService =
  createTutorPresenceService();

module.exports = {
  PRESENCE,
  createTutorPresenceService,
  tutorPresenceService,
};

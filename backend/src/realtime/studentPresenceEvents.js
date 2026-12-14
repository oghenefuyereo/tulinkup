"use strict";

const {
  createStudentPresenceAccessService
} = require("../services/studentPresenceAccessService");

const {
  subscribeToStudentPrivacyChanges
} = require("./studentPresencePrivacyEvents");

const EVENTS = Object.freeze({
  SUBSCRIBE: "student-presence:subscribe",
  SNAPSHOT: "student-presence:snapshot"
});

function registerStudentPresenceEvents(socket, {
  database,
  presence,
  access = createStudentPresenceAccessService({ database })
}) {
  const viewer = socket.data.user;

  if (viewer?.role !== "tutor") return;

  let conversationId = null;
  let studentId = null;
  let revision = 0;
  let timer = null;
  let heartbeat = null;
  let checking = false;
  let dirty = false;
  let lastCheck = 0;
  let lastSubscription = 0;
  let disposed = false;

  function publish(status) {
    if (!disposed && socket.connected && conversationId) {
      socket.emit(EVENTS.SNAPSHOT, {
        conversationId,
        presenceStatus: status
      });
    }
  }

  function schedule() {
    if (disposed || !socket.connected || !conversationId) return;

    dirty = true;

    if (checking || timer !== null) return;

    timer = setTimeout(() => {
      timer = null;
      dirty = false;
      refresh();
    }, Math.max(0, lastCheck + 1000 - Date.now()));

    timer.unref?.();
  }

  async function refresh() {
    if (disposed || !socket.connected || !conversationId) return;

    checking = true;
    lastCheck = Date.now();

    const version = revision;
    const requestedConversation = conversationId;

    try {
      const authorizedStudent = await access.getAuthorizedStudent(
        viewer,
        requestedConversation
      );

      if (
        disposed ||
        !socket.connected ||
        version !== revision ||
        requestedConversation !== conversationId
      ) {
        return;
      }

      studentId = authorizedStudent;

      publish(
        studentId ? presence.getPresence(studentId) : null
      );
    } catch {
      if (version === revision) {
        studentId = null;
        publish(null);
      }
    } finally {
      checking = false;

      if (dirty) schedule();
    }
  }

  const unsubscribePresence = presence.subscribe(event => {
    if (
      conversationId &&
      studentId === event.studentId
    ) {
      schedule();
    }
  });

  const unsubscribePrivacy = subscribeToStudentPrivacyChanges(id => {
    if (conversationId && (studentId === id || checking)) {
      revision++;
      studentId = null;
      publish(null);
      schedule();
    }
  });

  socket.on(EVENTS.SUBSCRIBE, (payload, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};

    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      Object.keys(payload).length !== 1
    ) {
      reply({ success: false });
      return;
    }

    const id = payload.conversationId;

    if (
      id !== null &&
      (
        typeof id !== "string" ||
        !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n
      )
    ) {
      reply({ success: false });
      return;
    }

    if (
      id !== null &&
      Date.now() - lastSubscription < 1000
    ) {
      reply({ success: false });
      return;
    }

    if (id !== null) lastSubscription = Date.now();

    revision++;
    conversationId = id;
    studentId = null;

    clearTimeout(timer);
    timer = null;
    dirty = false;

    if (conversationId) {
      publish(null);
      schedule();
    }

    reply({ success: true });
  });

  // Recheck authorization even when presence has not changed.
  heartbeat = setInterval(schedule, 10000);
  heartbeat.unref?.();

  socket.once("disconnect", () => {
    disposed = true;
    revision++;

    clearTimeout(timer);
    clearInterval(heartbeat);

    unsubscribePresence();
    unsubscribePrivacy();

    conversationId = null;
    studentId = null;
  });
}

module.exports = {
  EVENTS,
  registerStudentPresenceEvents
};

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createStudentPresenceService
} = require("../src/services/studentPresenceService");

const {
  createTutorPresenceService
} = require("../src/services/tutorPresenceService");

function setup(t) {
  const presence = createStudentPresenceService({
    disconnectGraceMs: 0
  });

  t.after(() => presence.dispose());

  return presence;
}

test("students default to offline, not appointment", t => {
  const presence = setup(t);
  assert.equal(presence.getPresence("1"), "offline");
});

test("student login and logout update presence", t => {
  const presence = setup(t);

  presence.connectSocket("1", "socket-a");
  assert.equal(presence.getPresence("1"), "online");

  presence.disconnectSocket("1", "socket-a");
  assert.equal(presence.getPresence("1"), "offline");
});

test("multiple student tabs preserve online presence", t => {
  const presence = setup(t);

  presence.connectSocket("1", "socket-a");
  presence.connectSocket("1", "socket-b");

  presence.disconnectSocket("1", "socket-a");
  assert.equal(presence.getPresence("1"), "online");

  presence.disconnectSocket("1", "socket-b");
  assert.equal(presence.getPresence("1"), "offline");
});

test("classroom participation takes priority over online", t => {
  const presence = setup(t);

  presence.connectSocket("1", "socket-a");

  presence.replaceRoomSession("1", "room-a", "participant-a");
  assert.equal(presence.getPresence("1"), "in_session");

  presence.finishRoom("room-a");
  assert.equal(presence.getPresence("1"), "online");
});

test("revoked student presence is cleared", t => {
  const presence = setup(t);

  presence.connectSocket("1", "socket-a");
  presence.replaceRoomSession("1", "room-a", "participant-a");

  presence.revokeStudent("1");

  assert.equal(presence.getPresence("1"), "offline");
});

test("student registry is separate from tutor registry", t => {
  const students = setup(t);
  const tutors = createTutorPresenceService();

  t.after(() => tutors.dispose());

  students.connectSocket("1", "student-socket");

  assert.equal(students.getPresence("1"), "online");
  assert.equal(tutors.getPresence("1"), "appointment");
});

test("presence events exclude private classroom details", t => {
  const presence = setup(t);
  const events = [];

  presence.subscribe(event => events.push(event));

  presence.replaceRoomSession(
    "1", "private-room", "private-participant"
  );

  assert.deepEqual(events, [{
    studentId: "1",
    presenceStatus: "in_session"
  }]);
});

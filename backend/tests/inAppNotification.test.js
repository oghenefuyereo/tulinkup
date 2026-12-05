"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { enqueueTutorApprovalNotification, listNotifications, markNotificationRead } = require("../src/services/inAppNotificationService");
process.env.FRONTEND_URL = "https://tulinkup-staging.vercel.app";
const id = "12345678-1234-4234-8234-123456789abc";

test("creates distinct approval and rejection notifications for the same authorized recipient", async () => {
  const jobs = [];
  const db = { query: async (sql, args) => { assert.match(sql, /INSERT INTO public\.in_app_notifications/); jobs.push(args); } };
  await enqueueTutorApprovalNotification(db, "42", "approved");
  await enqueueTutorApprovalNotification(db, "42", "rejected");
  assert.notEqual(jobs[0][0], jobs[1][0]);
  assert.deepEqual(jobs[0].slice(1), ["42", process.env.FRONTEND_URL, "tutor_approved"]);
  assert.deepEqual(jobs[1].slice(1), ["42", process.env.FRONTEND_URL, "tutor_rejected"]);
});

test("rejects invalid recipient or approval status without inserting", async () => {
  const db = { query: async () => assert.fail("unexpected query") };
  await assert.rejects(enqueueTutorApprovalNotification(db, "0", "approved"));
  await assert.rejects(enqueueTutorApprovalNotification(db, "42", "pending"));
});

test("lists bounded history and counts all unread notifications in the recipient scope", async () => {
  const db = { query: async (sql, args) => {
    assert.deepEqual(args, ["42", process.env.FRONTEND_URL]);
    assert.equal((sql.match(/recipient_user_id=\$1 AND scope=\$2/g)||[]).length, 2);
    assert.match(sql, /LIMIT 30/);
    return { rows: [{ unread_count: 45, notifications: [{ id }] }] };
  }};
  assert.deepEqual(await listNotifications(db, "42"), { unreadCount: 45, notifications: [{ id }] });
});

test("read update is scoped to the authenticated recipient and id; missing items are not revealed", async () => {
  const db = { query: async (sql, args) => {
    assert.match(sql, /recipient_user_id=\$1 AND scope=\$2 AND id=\$3::uuid/);
    assert.match(sql, /COALESCE\(read_at, now\(\)\)/);
    assert.deepEqual(args, ["42", process.env.FRONTEND_URL, id]);
    return { rowCount: 0 };
  }};
  assert.equal(await markNotificationRead(db, "42", id), false);
  assert.equal(await markNotificationRead({ query: async () => assert.fail("unexpected query") }, "42", "bad-id"), false);
});

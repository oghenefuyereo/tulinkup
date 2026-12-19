"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { enqueueTutorApprovalEmail } = require("../src/services/bookingEmailQueueService");

function mockClient(user) {
  const jobs = [];
  return {
    jobs,
    async query(sql, values) {
      if (sql.includes("FROM public.users")) return { rows: user ? [user] : [] };
      assert.match(sql, /INSERT INTO public\.booking_email_queue/);
      jobs.push({ id: values[0], scope: values[1], userId: values[2], payload: JSON.parse(values[3]) });
      return { rowCount: 1 };
    }
  };
}

const tutor = { id: "42", full_name: "<Test Tutor>", email: "tutor@example.invalid", role: "tutor", account_status: "active" };
process.env.FRONTEND_URL = "https://tulinkup-staging.vercel.app";
process.env.EMAIL_ENABLED = "true";

test("queues approval and rejection emails with the correct recipient and status", async () => {
  const client = mockClient(tutor);
  await enqueueTutorApprovalEmail(client, tutor.id, "approved");
  await enqueueTutorApprovalEmail(client, tutor.id, "rejected");
  assert.equal(client.jobs.length, 2);
  assert.notEqual(client.jobs[0].id, client.jobs[1].id);
  for (const job of client.jobs) {
    assert.equal(job.userId, tutor.id);
    assert.equal(job.scope, process.env.FRONTEND_URL);
    assert.equal(job.payload.to, tutor.email);
    assert.match(job.payload.html, /&lt;Test Tutor&gt;/);
    assert.match(job.payload.text, /https:\/\/tulinkup-staging\.vercel\.app\/dashboard\/tutor/);
  }
  assert.match(client.jobs[0].payload.subject, /approved/);
  assert.match(client.jobs[1].payload.text, /Rejected/);
});

test("does not queue emails for invalid recipients or decisions", async () => {
  for (const user of [null, { ...tutor, role: "student" }, { ...tutor, account_status: "suspended" }, { ...tutor, email: "invalid" }]) {
    const client = mockClient(user);
    await enqueueTutorApprovalEmail(client, tutor.id, "approved");
    assert.equal(client.jobs.length, 0);
  }
  const client = mockClient(tutor);
  await enqueueTutorApprovalEmail(client, tutor.id, "pending");
  assert.equal(client.jobs.length, 0);
});

test("respects the email feature flag", async () => {
  process.env.EMAIL_ENABLED = "false";
  try {
    const client = mockClient(tutor);
    await enqueueTutorApprovalEmail(client, tutor.id, "approved");
    assert.equal(client.jobs.length, 0);
  } finally {
    process.env.EMAIL_ENABLED = "true";
  }
});

test("course-only educator email does not advertise private tutoring", async()=>{
  const client=mockClient({...tutor,role:"student"});
  await enqueueTutorApprovalEmail(client,tutor.id,"approved",true);
  assert.equal(client.jobs.length,1);
  assert.match(client.jobs[0].payload.text,/Course authoring approved/);
  assert.match(client.jobs[0].payload.text,/dashboard\/workspace\/educator/);
  assert.doesNotMatch(client.jobs[0].payload.text,/dashboard\/tutor/);
});

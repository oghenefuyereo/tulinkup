"use strict";

const { randomUUID } = require("node:crypto");
const pool = require("../config/db");
const { sendEmail } = require("../services/emailService");
const { emailEnabled, emailScope } = require("../services/bookingEmailQueueService");

// One job per cycle; external network calls never run in a booking transaction.
// Leases allow recovery after interruption. The same UUID is used for every retry.
async function runBookingEmailCycle(db = pool, deliver = sendEmail) {
  if (!emailEnabled()) return;
  const scope = emailScope();
  await db.query(
    `UPDATE public.booking_email_queue
     SET status = 'failed', payload = NULL, lease_token = NULL,
         lease_expires_at = NULL, completed_at = now(),
         last_error_code = 'EMAIL_RETRY_LIMIT'
     WHERE scope = $1
       AND (status = 'pending' OR (status = 'processing' AND lease_expires_at <= now()))
       AND (attempt_count >= 5 OR created_at <= now() - interval '1 hour')`, [scope]
  );
  const { rows } = await db.query(
    `WITH candidate AS (
       SELECT id
       FROM public.booking_email_queue
       WHERE scope = $1 AND attempt_count < 5
         AND created_at > now() - interval '1 hour'
         AND available_at <= now()
         AND (status = 'pending' OR (status = 'processing' AND lease_expires_at <= now()))
       ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE public.booking_email_queue q
     SET status = 'processing', attempt_count = q.attempt_count + 1,
         lease_token = $2, lease_expires_at = now() + interval '2 minutes'
     FROM candidate WHERE q.id = candidate.id
     RETURNING q.*`, [scope, randomUUID()]
  );
  const job = rows[0];
  if (!job) return;
  async function finish(status, code = null) {
    await db.query(
      `UPDATE public.booking_email_queue
       SET status = $3, payload = NULL, lease_token = NULL,
           lease_expires_at = NULL, completed_at = now(), last_error_code = $4
       WHERE id = $1 AND lease_token = $2 AND status = 'processing'`,
      [job.id, job.lease_token, status, code]
    );
  }
  try {
    const notice = job.payload?.accountStatusNotice;
    const isAccountNotice =
      ["active", "suspended", "removed"].includes(notice) &&
      !job.reminder_id;

    const user = (await db.query(
      isAccountNotice
        ? `SELECT email FROM public.users
           WHERE id = $1 AND role IN ('student', 'tutor')`
        : `SELECT email FROM public.users
           WHERE id = $1 AND account_status = 'active'`,
      [job.recipient_user_id]
    )).rows[0];
    // Do not deliver saved content to an obsolete or removed address.
    if (!user || user.email !== job.payload.to) {
      await finish("skipped", "EMAIL_RECIPIENT_CHANGED");
      return;
    }
    if (job.reminder_id) {
      const { canDeliverSessionReminder } = require("../services/sessionReminderDeliveryService");
      if (!await canDeliverSessionReminder(db, job)) {
        await finish("skipped", "SESSION_REMINDER_INELIGIBLE");
        return;
      }
    }
    const { accountStatusNotice, ...emailPayload } = job.payload;
    const result = await deliver({ ...emailPayload, idempotencyKey: job.id });
    if (!result.sent) {
      await finish("skipped", "EMAIL_DISABLED");
      return;
    }
    await finish("sent");
  } catch {
    // Never log or persist raw provider responses, recipient addresses or content.
    if (job.attempt_count >= 5) {
      await finish("failed", "EMAIL_DELIVERY_FAILED");
      return;
    }
    await db.query(
      `UPDATE public.booking_email_queue
       SET status = 'pending', lease_token = NULL, lease_expires_at = NULL,
           available_at = now() + ($3::integer * interval '1 second'),
           last_error_code = 'EMAIL_DELIVERY_FAILED'
       WHERE id = $1 AND lease_token = $2 AND status = 'processing'`,
      [job.id, job.lease_token, 15 * (2 ** (job.attempt_count - 1))]
    );
  }
}

function createBookingEmailWorker() {
  let running = false, timer = null, active = null;
  function schedule() {
    if (!running) return;
    timer = setTimeout(() => {
      timer = null;
      active = runBookingEmailCycle()
        .catch(() => console.error("Booking email worker cycle failed."))
        .finally(() => { active = null; schedule(); });
    }, 1500);
  }
  return {
    start() {
      if (running || active) return;
      running = true;
      schedule();
    },
    async stop() {
      running = false;
      clearTimeout(timer);
      if (active) await active;
    },
  };
}

module.exports = { createBookingEmailWorker, runBookingEmailCycle };

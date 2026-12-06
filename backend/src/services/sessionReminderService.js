"use strict";

const { randomUUID } = require("node:crypto");

const {
  REMINDER_RULES,
} = require("../utils/sessionReminderTiming");

function reminderScope() {
  return new URL(
    process.env.FRONTEND_URL ||
    "http://localhost:3000"
  ).origin;
}

function validId(value) {
  return /^[1-9]\d{0,18}$/.test(String(value)) &&
    BigInt(value) <= 9223372036854775807n &&
    (
      typeof value !== "number" ||
      Number.isSafeInteger(value)
    );
}

// Reserve a reminder inside the caller's transaction.
// The notification must be queued before committing.
async function reserveReminder(client, reminder) {
  const {
    sessionType,
    sessionId,
    recipientId,
    scheduledAt,
    minutes,
    channel,
  } = reminder;

  if (!["one_on_one", "group"].includes(sessionType)) {
    throw new Error("Invalid reminder session type.");
  }

  if (!validId(sessionId) || !validId(recipientId)) {
    throw new Error("Invalid reminder reference.");
  }

  if (
    scheduledAt == null ||
    !Number.isFinite(new Date(scheduledAt).getTime())
  ) {
    throw new Error("Invalid reminder schedule.");
  }

  const rule = REMINDER_RULES.find(
    item => item.minutes === minutes
  );

  if (!rule || !rule.channels.includes(channel)) {
    throw new Error("Invalid reminder delivery rule.");
  }

  const result = await client.query(
    `INSERT INTO public.session_reminders (
       id,
       scope,
       session_type,
       session_reference_id,
       recipient_user_id,
       scheduled_at,
       reminder_minutes,
       channel
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT ON CONSTRAINT
       session_reminders_unique_delivery
     DO NOTHING
     RETURNING id`,
    [
      randomUUID(),
      reminderScope(),
      sessionType,
      String(sessionId),
      String(recipientId),
      new Date(scheduledAt).toISOString(),
      minutes,
      channel,
    ]
  );

  return result.rows[0]?.id || null;
}

module.exports = {
  reminderScope,
  reserveReminder,
};

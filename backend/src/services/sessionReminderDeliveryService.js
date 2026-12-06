"use strict";

const { reserveReminder, reminderScope } = require("./sessionReminderService");
const { discoverDueSessions } = require("./sessionReminderDiscoveryService");
const { getDueReminderRules } = require("../utils/sessionReminderTiming");
const { enqueueSessionNotification } = require("./inAppNotificationService");
const { isValidEmail } = require("./emailService");
const { emailEnabled, enqueueSessionReminderEmail } = require("./bookingEmailQueueService");
const {
  lockClassroom,
  lockEligibleRecipients,
  ownsSessionNotifications,
  withSessionTransaction,
} = require("./sessionNotificationEligibilityService");

function reminderSchedulerEnabled() {
  return process.env.SESSION_REMINDER_SCHEDULER_ENABLED === "true";
}

// Recheck eligibility while the classroom and recipient rows are locked.
async function getEligibleReminderDelivery(
  client,
  { sessionType, sessionId, scheduledAt },
  clock
) {
  const classroom = await lockClassroom(client, sessionType, sessionId);
  const isPrivate = sessionType === "one_on_one";
  const eligibleStatus = isPrivate ? "accepted" : "published";
  if (
    classroom?.status !== eligibleStatus ||
    new Date(classroom.scheduled_at).toISOString() !== new Date(scheduledAt).toISOString()
  ) {
    return null;
  }

  const column = isPrivate ? "booking_id" : "group_class_id";
  const live = await client.query(
    `SELECT id FROM public.live_sessions
     WHERE session_type = $1 AND ${column} = $2
       AND (started_at IS NOT NULL OR status IN ('live', 'completed', 'cancelled'))`,
    [sessionType, sessionId]
  );
  if (live.rows.length) return null;

  const recipients = await lockEligibleRecipients(client, sessionType, classroom);
  const rules = getDueReminderRules(scheduledAt, clock());
  return { recipients, rules };
}

async function queueDueSessionReminders(
  database,
  clock = () => new Date(),
  shouldContinue = () => true
) {
  const scope = reminderScope();
  if (!await ownsSessionNotifications(database, scope)) return;

  const candidates = await discoverDueSessions(database, clock());
  for (const candidate of candidates) {
    if (!shouldContinue()) break;
    // Commit the reservation and its notification together.
    await withSessionTransaction(database, async client => {
      const current = await getEligibleReminderDelivery(client, candidate, clock);
      if (!current) return;

      for (const user of current.recipients) {
        for (const rule of current.rules) {
          for (const channel of rule.channels) {
            if (channel === "email" && (!emailEnabled() || !isValidEmail(user.email))) {
              continue;
            }

            const id = await reserveReminder(client, {
              ...candidate,
              recipientId: user.id,
              minutes: rule.minutes,
              channel,
            });
            if (!id) continue;

            if (channel === "in_app") {
              await enqueueSessionNotification(
                client,
                user.id,
                `session_reminder_${rule.minutes}_${user.role}`
              );
            } else {
              await enqueueSessionReminderEmail(client, id, user, {
                sessionType: candidate.sessionType,
                scheduledAt: candidate.scheduledAt,
              });
            }
          }
        }
      }
    });
  }
}

// Run immediately before the outbox dispatches each attempt.
async function canDeliverSessionReminder(database, job, clock = () => new Date()) {
  if (!reminderSchedulerEnabled() || job.scope !== reminderScope()) return false;
  return withSessionTransaction(database, async client => {
    if (!await ownsSessionNotifications(client, job.scope)) return false;
    const { rows: [row] } = await client.query(
      `SELECT session_type, session_reference_id, scheduled_at, reminder_minutes
       FROM public.session_reminders
       WHERE id = $1 AND scope = $2 AND recipient_user_id = $3 AND channel = 'email'`,
      [job.reminder_id, job.scope, job.recipient_user_id]
    );
    if (!row) return false;

    const current = await getEligibleReminderDelivery(client, {
      sessionType: row.session_type,
      sessionId: row.session_reference_id,
      scheduledAt: row.scheduled_at,
    }, clock);
    if (!current) return false;

    const due = current.rules.some(rule => rule.minutes === row.reminder_minutes);
    return due && current.recipients.some(user =>
      String(user.id) === String(job.recipient_user_id) &&
      user.email === job.payload.to
    );
  });
}

module.exports = {
  canDeliverSessionReminder,
  queueDueSessionReminders,
  reminderSchedulerEnabled,
};

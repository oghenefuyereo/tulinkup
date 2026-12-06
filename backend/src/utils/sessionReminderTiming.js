"use strict";

const CLASSROOM_GRACE_MINUTES = 15;
const MINUTE_MS = 60 * 1000;

const REMINDER_RULES = Object.freeze([
  Object.freeze({
    minutes: 1440,
    minimumRemaining: 1380,
    channels: Object.freeze(["email"]),
  }),
  Object.freeze({
    minutes: 60,
    minimumRemaining: 45,
    channels: Object.freeze(["email", "in_app"]),
  }),
  Object.freeze({
    minutes: 15,
    minimumRemaining: 0,
    channels: Object.freeze(["in_app"]),
  }),
]);

function getDueReminderRules(
  scheduledAt,
  now = new Date()
) {
  if (scheduledAt == null || now == null) {
    return [];
  }

  const start = new Date(scheduledAt).getTime();
  const current = new Date(now).getTime();

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(current) ||
    start <= current
  ) {
    return [];
  }

  const remaining = (start - current) / MINUTE_MS;

  return REMINDER_RULES.filter(rule =>
    remaining <= rule.minutes &&
    remaining > rule.minimumRemaining
  );
}

module.exports = {
  CLASSROOM_GRACE_MINUTES,
  REMINDER_RULES,
  getDueReminderRules,
};

"use strict";

const pool = require("../config/db");
const {queueReviewReminders}=require("../services/verifiedTutorReviews");
const {
  queueDueSessionReminders,
  reminderSchedulerEnabled,
} = require("../services/sessionReminderDeliveryService");
const { notifyMissedSessions } = require("../services/sessionAttendanceService");

function createSessionReminderWorker(database = pool) {
  let running = false;
  let timer;
  let active;
  const shouldContinue = () => running;

  async function runCycle() {
    try {
      await queueDueSessionReminders(database, () => new Date(), shouldContinue);
    } catch {
      console.error("Session reminder cycle failed.");
    }

    if (!running) return;

    try {
      await notifyMissedSessions(database, new Date(), shouldContinue);
    } catch {
      console.error("Missed session notification cycle failed.");
    }
    if(!running)return;
    try{await queueReviewReminders(database);}catch{console.warn("Tutor review reminders will retry.");}
  }

  // Wait for each cycle to finish before scheduling the next one.
  function schedule(delay) {
    if (!running) return;

    timer = setTimeout(() => {
      active = runCycle().finally(() => {
        active = null;
        schedule(30_000);
      });
    }, delay);
  }

  return {
    start() {
      if (!reminderSchedulerEnabled() || running || active) return;
      running = true;
      schedule(0);
    },
    async stop() {
      running = false;
      clearTimeout(timer);
      await active;
    },
  };
}

module.exports = { createSessionReminderWorker };

const pool = require("../config/db");

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

let timer = null;
let running = null;

async function cleanupExpiredCampusData(database = pool) {
  const challenges = await database.query(`
    DELETE FROM public.campus_email_challenges
    WHERE ctid IN (
      SELECT ctid
      FROM public.campus_email_challenges
      WHERE expires_at < NOW() - INTERVAL '24 hours'
      ORDER BY expires_at
      LIMIT 500
      FOR UPDATE SKIP LOCKED
    )
  `);

  const rateLimits = await database.query(`
    DELETE FROM public.campus_email_rate_limits
    WHERE ctid IN (
      SELECT ctid
      FROM public.campus_email_rate_limits
      WHERE expires_at < NOW() - INTERVAL '24 hours'
      ORDER BY expires_at
      LIMIT 500
      FOR UPDATE SKIP LOCKED
    )
  `);

  return {
    challengesRemoved: challenges.rowCount,
    rateLimitsRemoved: rateLimits.rowCount,
  };
}

function startCampusCleanupWorker() {
  if (
    process.env.CAMPUS_MEMBERSHIP_ENABLED !== "true" ||
    timer
  ) {
    return;
  }

  const run = () => {
    if (running) return;

    running = cleanupExpiredCampusData()
      .catch(() => {
        console.error("Campus verification cleanup failed.");
      })
      .finally(() => {
        running = null;
      });
  };

  timer = setInterval(run, CLEANUP_INTERVAL_MS);
  timer.unref();

  run();

  console.log("Campus verification cleanup worker started.");
}

async function stopCampusCleanupWorker() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }

  if (running) {
    await running;
  }
}

module.exports = {
  cleanupExpiredCampusData,
  startCampusCleanupWorker,
  stopCampusCleanupWorker,
};

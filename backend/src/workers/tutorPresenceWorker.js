"use strict";

function createTutorPresenceWorker({
  service,
  intervalMs = 60000,
  logger = console,
  schedule = setInterval,
  cancel = clearInterval
}) {
  if (
    !service ||
    typeof service.reconcileAllRooms !== "function"
  ) {
    throw new TypeError("Presence recovery service is required.");
  }

  if (
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 1000
  ) {
    throw new TypeError("Invalid presence recovery interval.");
  }

  let timer = null;
  let running = null;
  let started = false;

  function tick() {
    if (!started) {
      return Promise.resolve();
    }

    if (running) {
      return running;
    }

    running = Promise.resolve()
      .then(() => service.reconcileAllRooms())
      .then(result => {
        if (result.failed > 0) {
          logger.warn(
            "Tutor presence reconciliation partially failed.",
            { failed: result.failed }
          );
        }

        return result;
      })
      .catch(() => {
        logger.error(
          "Tutor presence reconciliation failed."
        );
      })
      .finally(() => {
        running = null;
      });

    return running;
  }

  function start() {
    if (started) return;

    started = true;

    timer = schedule(tick, intervalMs);
    timer?.unref?.();

    void tick();
  }

  async function stop() {
    started = false;

    if (timer !== null) {
      cancel(timer);
      timer = null;
    }

    if (running) {
      await running;
    }
  }

  return Object.freeze({
    start,
    stop,
    tick
  });
}

module.exports = {
  createTutorPresenceWorker
};

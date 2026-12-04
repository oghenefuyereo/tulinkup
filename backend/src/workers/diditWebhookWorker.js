"use strict";

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  claimDiditEvent,
  completeDiditEvent,
  failDiditEvent,
  recoverExpiredDiditLeases,
} = require("../services/diditWebhookQueueService");

const {
  reconcileDiditEvent,
} = require("../services/diditReconciliationService");

const POLL_INTERVAL_MS = 3000;
const MAX_EVENTS_PER_CYCLE = 10;

// Convert processing errors into safe operational codes.
// Never log raw provider responses or identity information.
function classifyProcessingError(error) {
  if (
    error?.code ===
    "VERIFICATION_RECONCILIATION_RETRY"
  ) {
    return "reconciliation_retry";
  }

  if (
    [
      "DECISION_RETRIEVAL_FAILED",
      "INVALID_DECISION_RESPONSE",
    ].includes(error?.code)
  ) {
    return "provider_unavailable";
  }

  if (error?.statusCode === 409) {
    return "association_pending";
  }

  if (
    [401, 403, 404].includes(error?.statusCode)
  ) {
    return "verification_unavailable";
  }

  if (
    [
      "08000",
      "08003",
      "08006",
      "40001",
      "40P01",
      "55P03",
      "57014",
      "57P01",
      "ECONNRESET",
      "ECONNREFUSED",
      "ETIMEDOUT",
    ].includes(error?.code)
  ) {
    return "database_unavailable";
  }

  return "processing_failed";
}

// Process a single claimed event.
// Reconciliation already provides persistent deduplication.
async function processDiditClaim(
  claim,
  database
) {
  try {
    await reconcileDiditEvent(
      claim.event,
      database
    );
  } catch (error) {
    const errorCode =
      classifyProcessingError(error);

    const status = await failDiditEvent(
      claim,
      errorCode,
      database
    );

    return {
      outcome: status || "lease_lost",
      errorCode,
    };
  }

  // Keep completion separate from reconciliation failures.
  // If completion fails, lease recovery can safely retry
  // the already reconciled event.
  const completed = await completeDiditEvent(
    claim,
    database
  );

  return {
    outcome: completed
      ? "completed"
      : "lease_lost",
  };
}

// Process a bounded batch without overlapping cycles.
async function runDiditWorkerCycle({
  database,
  shouldStop = () => false,
} = {}) {
  requireDiditEnabled();

  const summary = {
    claimed: 0,
    completed: 0,
    retried: 0,
    failed: 0,
    leaseLost: 0,
    recovered: 0,
  };

  if (shouldStop()) {
    return summary;
  }

  const recovery =
    await recoverExpiredDiditLeases(database);

  summary.recovered = recovery.recovered;
  summary.failed = recovery.failed;

  for (
    let i = 0;
    i < MAX_EVENTS_PER_CYCLE;
    i++
  ) {
    if (shouldStop()) {
      break;
    }

    const claim = await claimDiditEvent(
      database
    );

    if (!claim) {
      break;
    }

    summary.claimed++;

    const result = await processDiditClaim(
      claim,
      database
    );

    switch (result.outcome) {
      case "completed":
        summary.completed++;
        break;

      case "pending":
        summary.retried++;
        break;

      case "failed":
        summary.failed++;
        break;

      case "lease_lost":
        summary.leaseLost++;
        break;

      default:
        throw new Error(
          "Unexpected queue processing outcome."
        );
    }
  }

  return summary;
}

// Create a controlled worker lifecycle.
// The worker does not start automatically when imported.
function createDiditWebhookWorker({
  database,
} = {}) {
  let running = false;
  let timer = null;
  let activeCycle = null;

  function schedule(delay) {
    if (!running) {
      return;
    }

    timer = setTimeout(() => {
      timer = null;
      tick();
    }, delay);
  }

  function tick() {
    if (!running || activeCycle) {
      return;
    }

    activeCycle = runDiditWorkerCycle({
      database,
      shouldStop: () => !running,
    })
      .then(summary => {
        if (summary.failed > 0) {
          console.warn(
            "Didit queue contains newly failed events.",
            { count: summary.failed }
          );
        }
      })
      .catch(() => {
        console.error(
          "Didit webhook worker cycle failed."
        );
      })
      .finally(() => {
        activeCycle = null;

        if (running) {
          schedule(POLL_INTERVAL_MS);
        }
      });
  }

  function start() {
    if (running || activeCycle) {
      return false;
    }

    requireDiditEnabled();

    running = true;

    schedule(0);

    return true;
  }

  async function stop() {
    running = false;

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (activeCycle) {
      await activeCycle;
    }
  }

  function isRunning() {
    return running;
  }

  return Object.freeze({
    start,
    stop,
    isRunning,
  });
}

module.exports = {
  POLL_INTERVAL_MS,
  MAX_EVENTS_PER_CYCLE,
  classifyProcessingError,
  processDiditClaim,
  runDiditWorkerCycle,
  createDiditWebhookWorker,
};

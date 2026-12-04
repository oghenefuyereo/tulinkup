"use strict";

const {
  test,
  beforeEach,
} = require("node:test");

const assert = require("node:assert/strict");

let enabled;
let claims;
let calls;
let reconcileError;
let completionError;
let completionResult;
let failureResult;
let recoveryResult;
let reconcileHook;

function mockModule(modulePath, exports) {
  const filename = require.resolve(modulePath);

  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
  };
}

mockModule("../src/config/didit", {
  requireDiditEnabled() {
    if (!enabled) {
      throw Object.assign(
        new Error("Disabled"),
        { statusCode: 503 }
      );
    }

    return { environment: "test" };
  },
});

mockModule(
  "../src/services/diditWebhookQueueService",
  {
    async claimDiditEvent() {
      calls.push("claim");
      return claims.shift() || null;
    },

    async completeDiditEvent(claim) {
      calls.push(["complete", claim.queueId]);

      if (completionError) {
        throw completionError;
      }

      return completionResult;
    },

    async failDiditEvent(claim, code) {
      calls.push(["fail", claim.queueId, code]);
      return failureResult;
    },

    async recoverExpiredDiditLeases() {
      calls.push("recover");
      return recoveryResult;
    },
  }
);

mockModule(
  "../src/services/diditReconciliationService",
  {
    async reconcileDiditEvent(event) {
      calls.push(["reconcile", event.eventId]);

      if (reconcileHook) {
        await reconcileHook();
      }

      if (reconcileError) {
        throw reconcileError;
      }

      return { duplicate: false };
    },
  }
);

const {
  POLL_INTERVAL_MS,
  MAX_EVENTS_PER_CYCLE,
  classifyProcessingError,
  processDiditClaim,
  runDiditWorkerCycle,
  createDiditWebhookWorker,
} = require("../src/workers/diditWebhookWorker");

function createClaim(id = 1) {
  return {
    queueId: String(id),
    event: {
      eventId: `synthetic-event-${id}`,
    },
  };
}

function deferred() {
  let resolve;

  const promise = new Promise(done => {
    resolve = done;
  });

  return { promise, resolve };
}

beforeEach(() => {
  enabled = true;
  claims = [];
  calls = [];
  reconcileError = null;
  completionError = null;
  completionResult = true;
  failureResult = "pending";
  recoveryResult = {
    recovered: 0,
    failed: 0,
  };
  reconcileHook = null;
});

test("Uses bounded worker configuration", () => {
  assert.equal(POLL_INTERVAL_MS, 3000);
  assert.equal(MAX_EVENTS_PER_CYCLE, 10);
});

test("Classifies reconciliation conflicts", () => {
  assert.equal(
    classifyProcessingError({
      code: "VERIFICATION_RECONCILIATION_RETRY",
    }),
    "reconciliation_retry"
  );
});

test("Classifies provider failures", () => {
  for (const code of [
    "DECISION_RETRIEVAL_FAILED",
    "INVALID_DECISION_RESPONSE",
  ]) {
    assert.equal(
      classifyProcessingError({ code }),
      "provider_unavailable"
    );
  }
});

test("Classifies pending associations", () => {
  assert.equal(
    classifyProcessingError({ statusCode: 409 }),
    "association_pending"
  );
});

test("Classifies unavailable verification records", () => {
  for (const statusCode of [401, 403, 404]) {
    assert.equal(
      classifyProcessingError({ statusCode }),
      "verification_unavailable"
    );
  }
});

test("Classifies database failures", () => {
  for (const code of [
    "08006",
    "40001",
    "40P01",
    "55P03",
    "57014",
    "ECONNRESET",
    "ECONNREFUSED",
    "ETIMEDOUT",
  ]) {
    assert.equal(
      classifyProcessingError({ code }),
      "database_unavailable"
    );
  }
});

test("Sanitizes unknown processing errors", () => {
  assert.equal(
    classifyProcessingError(
      new Error("Synthetic sensitive information")
    ),
    "processing_failed"
  );

  assert.equal(
    classifyProcessingError(null),
    "processing_failed"
  );
});

test("Completes successfully reconciled events", async () => {
  const result = await processDiditClaim(
    createClaim()
  );

  assert.equal(result.outcome, "completed");

  assert.deepEqual(calls, [
    ["reconcile", "synthetic-event-1"],
    ["complete", "1"],
  ]);
});

test("Schedules retries after provider failures", async () => {
  reconcileError = {
    code: "DECISION_RETRIEVAL_FAILED",
  };

  const result = await processDiditClaim(
    createClaim()
  );

  assert.deepEqual(result, {
    outcome: "pending",
    errorCode: "provider_unavailable",
  });

  assert.deepEqual(calls, [
    ["reconcile", "synthetic-event-1"],
    ["fail", "1", "provider_unavailable"],
  ]);
});

test("Reports exhausted processing attempts", async () => {
  reconcileError = new Error("Synthetic failure");
  failureResult = "failed";

  const result = await processDiditClaim(
    createClaim()
  );

  assert.equal(result.outcome, "failed");
});

test("Handles lease loss during completion", async () => {
  completionResult = false;

  const result = await processDiditClaim(
    createClaim()
  );

  assert.equal(result.outcome, "lease_lost");
});

test("Handles lease loss during retry scheduling", async () => {
  reconcileError = new Error("Synthetic failure");
  failureResult = null;

  const result = await processDiditClaim(
    createClaim()
  );

  assert.equal(result.outcome, "lease_lost");
});

test("Does not misclassify completion database failures", async () => {
  completionError = new Error(
    "Synthetic completion failure"
  );

  await assert.rejects(
    processDiditClaim(createClaim()),
    /Synthetic completion failure/
  );

  assert.deepEqual(calls, [
    ["reconcile", "synthetic-event-1"],
    ["complete", "1"],
  ]);
});

test("Rejects worker cycles while disabled", async () => {
  enabled = false;

  await assert.rejects(
    runDiditWorkerCycle(),
    { statusCode: 503 }
  );

  assert.deepEqual(calls, []);
});

test("Recovers expired leases before claiming work", async () => {
  recoveryResult = {
    recovered: 2,
    failed: 1,
  };

  const result = await runDiditWorkerCycle();

  assert.equal(result.recovered, 2);
  assert.equal(result.failed, 1);

  assert.deepEqual(calls, [
    "recover",
    "claim",
  ]);
});

test("Processes available events sequentially", async () => {
  claims = [
    createClaim(1),
    createClaim(2),
  ];

  const result = await runDiditWorkerCycle();

  assert.equal(result.claimed, 2);
  assert.equal(result.completed, 2);

  assert.deepEqual(calls, [
    "recover",
    "claim",
    ["reconcile", "synthetic-event-1"],
    ["complete", "1"],
    "claim",
    ["reconcile", "synthetic-event-2"],
    ["complete", "2"],
    "claim",
  ]);
});

test("Enforces the maximum batch size", async () => {
  claims = Array.from(
    { length: 15 },
    (_, i) => createClaim(i + 1)
  );

  const result = await runDiditWorkerCycle();

  assert.equal(result.claimed, 10);
  assert.equal(result.completed, 10);
  assert.equal(claims.length, 5);
});

test("Counts retried events correctly", async () => {
  claims = [createClaim()];
  reconcileError = new Error("Synthetic failure");

  const result = await runDiditWorkerCycle();

  assert.equal(result.retried, 1);
  assert.equal(result.completed, 0);
});

test("Counts permanently failed events correctly", async () => {
  claims = [createClaim()];
  reconcileError = new Error("Synthetic failure");
  failureResult = "failed";

  const result = await runDiditWorkerCycle();

  assert.equal(result.failed, 1);
});

test("Counts lost leases correctly", async () => {
  claims = [createClaim()];
  completionResult = false;

  const result = await runDiditWorkerCycle();

  assert.equal(result.leaseLost, 1);
});

test("Skips work when shutdown is requested", async () => {
  const result = await runDiditWorkerCycle({
    shouldStop: () => true,
  });

  assert.equal(result.claimed, 0);
  assert.deepEqual(calls, []);
});

test("Finishes current work before stopping", async () => {
  claims = [
    createClaim(1),
    createClaim(2),
  ];

  let stopping = false;

  reconcileHook = async () => {
    stopping = true;
  };

  const result = await runDiditWorkerCycle({
    shouldStop: () => stopping,
  });

  assert.equal(result.completed, 1);
  assert.equal(claims.length, 1);
});

test("Does not start automatically", async () => {
  const worker = createDiditWebhookWorker();

  assert.equal(worker.isRunning(), false);
  assert.deepEqual(calls, []);

  await worker.stop();
});

test("Rejects startup while disabled", async () => {
  enabled = false;

  const worker = createDiditWebhookWorker();

  assert.throws(
    () => worker.start(),
    { statusCode: 503 }
  );

  assert.equal(worker.isRunning(), false);

  await worker.stop();
});

test("Prevents duplicate worker startup", async () => {
  const worker = createDiditWebhookWorker();

  try {
    assert.equal(worker.start(), true);
    assert.equal(worker.start(), false);
    assert.equal(worker.isRunning(), true);
  } finally {
    await worker.stop();
  }

  assert.equal(worker.isRunning(), false);
});

test("Cancels scheduled work during shutdown", async () => {
  const worker = createDiditWebhookWorker();

  worker.start();
  await worker.stop();

  assert.equal(worker.isRunning(), false);
  assert.deepEqual(calls, []);
});

test("Waits for active processing during shutdown", {
  timeout: 5000,
}, async () => {
  const entered = deferred();
  const release = deferred();

  claims = [
    createClaim(1),
    createClaim(2),
  ];

  reconcileHook = async () => {
    entered.resolve();
    await release.promise;
  };

  const worker = createDiditWebhookWorker();

  try {
    worker.start();

    await entered.promise;

    let stopped = false;

    const stopping = worker.stop().then(() => {
      stopped = true;
    });

    await Promise.resolve();

    assert.equal(stopped, false);
    assert.equal(worker.start(), false);

    release.resolve();

    await stopping;

    assert.equal(stopped, true);
    assert.equal(claims.length, 1);

    assert.deepEqual(calls, [
      "recover",
      "claim",
      ["reconcile", "synthetic-event-1"],
      ["complete", "1"],
    ]);
  } finally {
    release.resolve();
    await worker.stop();
  }
});

test("Supports restarting a stopped worker", async () => {
  const worker = createDiditWebhookWorker();

  try {
    assert.equal(worker.start(), true);

    await worker.stop();

    assert.equal(worker.start(), true);
  } finally {
    await worker.stop();
  }

  assert.equal(worker.isRunning(), false);
});

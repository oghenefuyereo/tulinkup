"use strict";

const {
  validateSubscription,
  getEligibleTutorIds,
  createSubscriptionRateLimiter
} = require("../services/publicPresenceSubscriptionService");

const MAX_PUBLIC_CONNECTIONS = 500;
const MAX_CONCURRENT_QUERIES = 4;
const MAX_CONNECTION_ATTEMPTS_PER_MINUTE = 600;
const MAX_QUERY_REQUESTS_PER_MINUTE = 1200;
const SUBSCRIPTION_LIFETIME_MS = 60000;

function registerPublicPresenceNamespace(
  io,
  {
    database,
    presence,
    limits = {}
  }
) {
  const maxConnections =
    limits.maxConnections ?? MAX_PUBLIC_CONNECTIONS;

  const maxConcurrentQueries =
    limits.maxConcurrentQueries ?? MAX_CONCURRENT_QUERIES;

  const maxConnectionAttempts =
    limits.maxConnectionAttempts ??
    MAX_CONNECTION_ATTEMPTS_PER_MINUTE;

  const maxQueryRequests =
    limits.maxQueryRequests ??
    MAX_QUERY_REQUESTS_PER_MINUTE;

  const subscriptionLifetimeMs =
    limits.subscriptionLifetimeMs ??
    SUBSCRIPTION_LIFETIME_MS;

  for (const value of [
    maxConnections,
    maxConcurrentQueries,
    maxConnectionAttempts,
    maxQueryRequests,
    subscriptionLifetimeMs
  ]) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(
        "Invalid public presence resource limit."
      );
    }
  }

  const connectionLimiter =
    createSubscriptionRateLimiter({
      limit: maxConnectionAttempts
    });

  const queryLimiter =
    createSubscriptionRateLimiter({
      limit: maxQueryRequests
    });

  const namespace = io.of("/presence");

  const connections = new Map();
  const pendingUpdates = new Set();

  let activeQueries = 0;
  let disposed = false;

  namespace.use((socket, next) => {
    if (disposed) {
      return next(new Error("Presence unavailable."));
    }

    if (
      !connectionLimiter.allow() ||
      connections.size >= maxConnections
    ) {
      const error = new Error(
        "Presence temporarily unavailable."
      );

      error.data = {
        code: "PUBLIC_PRESENCE_LIMIT"
      };

      return next(error);
    }

    return next();
  });

  // Bound public presence database workload.
  async function checkEligibility(ids) {
    if (ids.length === 0) {
      return [];
    }

    if (
      activeQueries >= maxConcurrentQueries ||
      !queryLimiter.allow()
    ) {
      throw new Error("Presence temporarily unavailable.");
    }

    activeQueries++;

    try {
      return await getEligibleTutorIds(database, ids);
    } finally {
      activeQueries--;
    }
  }

  function sendSnapshot(socket, state) {
    socket.emit("presence:snapshot", {
      statuses: Object.fromEntries(state.statuses)
    });
  }

  function clearSubscription(state) {
    clearTimeout(state.expiryTimer);
    state.expiryTimer = null;
    state.statuses.clear();
  }

  function acknowledge(callback, result) {
    if (typeof callback === "function") {
      callback(result);
    }
  }

  namespace.on("connection", socket => {
    // Public connections must never disconnect
    // an authenticated private namespace.
    if (
      disposed ||
      connections.size >= maxConnections
    ) {
      socket.disconnect(false);
      return;
    }

    const state = {
      statuses: new Map(),
      limiter: createSubscriptionRateLimiter(),
      expiryTimer: null,
      busy: false,
      pendingTutorIds: new Set(),
      invalidated: false
    };

    connections.set(socket.id, state);

    socket.once("disconnect", () => {
      clearSubscription(state);
      connections.delete(socket.id);
    });

    socket.on(
      "presence:subscribe",
      async (payload, callback) => {
        if (!state.limiter.allow()) {
          acknowledge(callback, {
            success: false,
            code: "RATE_LIMITED"
          });

          return;
        }

        let tutorIds;

        try {
          tutorIds = validateSubscription(payload);
        } catch {
          acknowledge(callback, {
            success: false,
            code: "INVALID_SUBSCRIPTION"
          });

          return;
        }

        if (state.busy) {
          acknowledge(callback, {
            success: false,
            code: "SUBSCRIPTION_BUSY"
          });

          return;
        }

        state.busy = true;
        state.invalidated = false;
        state.pendingTutorIds = new Set(tutorIds);

        clearSubscription(state);

        try {
          const eligibleIds = await checkEligibility(
            tutorIds
          );

          if (
            !socket.connected ||
            connections.get(socket.id) !== state
          ) {
            return;
          }

          if (state.invalidated) {
            throw new Error("Tutor eligibility changed.");
          }

          for (const tutorId of eligibleIds) {
            state.statuses.set(
              tutorId,
              presence.getPresence(tutorId)
            );
          }

          // Subscriptions must be renewed periodically
          // so tutor eligibility does not remain stale.
          if (state.statuses.size > 0) {
            state.expiryTimer = setTimeout(() => {
              clearSubscription(state);

              if (socket.connected) {
                sendSnapshot(socket, state);
              }
            }, subscriptionLifetimeMs);

            state.expiryTimer.unref?.();
          }

          sendSnapshot(socket, state);

          acknowledge(callback, {
            success: true
          });
        } catch {
          clearSubscription(state);

          if (socket.connected) {
            sendSnapshot(socket, state);

            acknowledge(callback, {
              success: false,
              code: "PRESENCE_UNAVAILABLE"
            });
          }
        } finally {
          state.busy = false;
          state.pendingTutorIds.clear();
        }
      }
    );
  });

  // Recheck tutor eligibility before broadcasting
  // a server-generated presence change.
  async function publishUpdate(tutorId) {
    if (
      disposed ||
      pendingUpdates.has(tutorId)
    ) {
      return;
    }

    const hasSubscribers = [...connections.values()]
      .some(state => state.statuses.has(tutorId));

    if (!hasSubscribers) {
      return;
    }

    pendingUpdates.add(tutorId);

    try {
      let eligible = false;

      try {
        const ids = await checkEligibility([tutorId]);

        eligible = ids.includes(tutorId);
      } catch {
        // Fail closed when eligibility cannot be verified.
        eligible = false;
      }

      for (const [socketId, state] of connections) {
        if (!state.statuses.has(tutorId)) {
          continue;
        }

        const socket = namespace.sockets.get(socketId);

        if (!socket?.connected) {
          continue;
        }

        if (!eligible) {
          state.statuses.delete(tutorId);

          sendSnapshot(socket, state);

          continue;
        }

        const presenceStatus =
          presence.getPresence(tutorId);

        if (
          state.statuses.get(tutorId) ===
          presenceStatus
        ) {
          continue;
        }

        state.statuses.set(tutorId, presenceStatus);

        socket.emit("presence:updated", {
          tutorId,
          presenceStatus
        });
      }
    } finally {
      pendingUpdates.delete(tutorId);
    }
  }

  const unsubscribe = presence.subscribe(
    ({ tutorId }) => {
      void publishUpdate(tutorId).catch(() => {});
    }
  );

  // Remove cached public eligibility after a committed change.
  function invalidateTutor(tutorId) {
    const id = String(tutorId);

    for (const [socketId, state] of connections) {
      if (state.pendingTutorIds.has(id)) {
        state.invalidated = true;
      }

      if (state.statuses.delete(id)) {
        const socket =
          namespace.sockets.get(socketId);

        if (socket?.connected) {
          sendSnapshot(socket, state);
        }
      }
    }
  }

  function dispose() {
    if (disposed) {
      return;
    }

    disposed = true;

    unsubscribe();

    for (const state of connections.values()) {
      clearSubscription(state);
    }

    namespace.disconnectSockets(false);

    connections.clear();
  }

  return Object.freeze({
    namespace,
    invalidateTutor,
    dispose
  });
}

module.exports = {
  registerPublicPresenceNamespace,
  MAX_PUBLIC_CONNECTIONS,
  MAX_CONCURRENT_QUERIES,
  MAX_CONNECTION_ATTEMPTS_PER_MINUTE,
  MAX_QUERY_REQUESTS_PER_MINUTE,
  SUBSCRIPTION_LIFETIME_MS
};

import { io } from "socket.io-client";
import { getRealtimeUrl } from "./realtimeClient.js";

export const PRESENCE_STATUSES = Object.freeze([
  "online",
  "appointment",
  "in_session",
]);

const validStatuses = new Set(PRESENCE_STATUSES);

const MAX_TUTORS = 100;
const MIN_SUBSCRIPTION_INTERVAL_MS = 6000;
const RENEW_INTERVAL_MS = 40000;
const MAX_RECONNECT_ATTEMPTS = 8;

export function normalizeTutorPresenceId(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number"
  ) {
    return null;
  }

  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value)
  ) {
    return null;
  }

  const id = String(value);

  if (
    !/^[1-9]\d{0,18}$/.test(id) ||
    BigInt(id) > 9223372036854775807n
  ) {
    return null;
  }

  return id;
}

export function normalizePresenceStatus(value) {
  return validStatuses.has(value)
    ? value
    : null;
}

export function createPublicPresenceClient({
  onChange = () => {},
  serverUrl = getRealtimeUrl(),
  socketFactory = io,
} = {}) {
  let socket = null;
  let stopped = false;
  let desiredIds = [];
  let requestedIds = new Set();

  let statuses = {};
  let phase = "initial";

  let subscriptionTimer = null;
  let renewalTimer = null;
  let retryTimer = null;

  let attempts = 0;
  let lastSent = 0;
  let busy = false;
  let requestVersion = 0;

  function publish(nextPhase = phase) {
    phase = nextPhase;

    if (!stopped) {
      onChange({
        phase,
        statuses: { ...statuses },
      });
    }
  }

  function clearTimers() {
    clearTimeout(subscriptionTimer);
    clearTimeout(retryTimer);
    clearInterval(renewalTimer);

    subscriptionTimer = null;
    retryTimer = null;
    renewalTimer = null;
  }

  function resetSubscription() {
    requestVersion++;
    busy = false;
    requestedIds = new Set();
    statuses = {};
  }

  function closeSocket() {
    clearTimers();
    resetSubscription();

    const current = socket;

    socket = null;

    if (current) {
      current.removeAllListeners();
      current.disconnect();
    }

    attempts = 0;
    lastSent = 0;
  }

  function scheduleSubscription(delay = 200) {
    if (
      stopped ||
      !socket?.connected ||
      busy ||
      !desiredIds.length
    ) {
      return;
    }

    clearTimeout(subscriptionTimer);

    const remaining = Math.max(
      0,
      lastSent +
        MIN_SUBSCRIPTION_INTERVAL_MS -
        Date.now()
    );

    subscriptionTimer = setTimeout(() => {
      subscriptionTimer = null;
      sendSubscription();
    }, Math.max(delay, remaining));
  }

  function sendSubscription() {
    if (
      stopped ||
      !socket?.connected ||
      busy ||
      !desiredIds.length
    ) {
      return;
    }

    const current = socket;
    const ids = [...desiredIds];

    requestedIds = new Set(ids);
    busy = true;
    lastSent = Date.now();

    const version = ++requestVersion;

    current.timeout(8000).emit(
      "presence:subscribe",
      { tutorIds: ids },
      (error, response) => {
        if (
          stopped ||
          socket !== current ||
          version !== requestVersion
        ) {
          return;
        }

        busy = false;

        if (error || response?.success !== true) {
          statuses = {};
          requestedIds = new Set();

          publish("unavailable");

          scheduleSubscription(10000);
          return;
        }

        if (
          ids.join(",") !== desiredIds.join(",")
        ) {
          scheduleSubscription();
        }
      }
    );
  }

  function scheduleReconnect() {
    if (
      stopped ||
      !socket ||
      !desiredIds.length ||
      retryTimer
    ) {
      return;
    }

    if (attempts >= MAX_RECONNECT_ATTEMPTS) {
      publish("unavailable");
      return;
    }

    const delay = Math.min(
      2000 * 2 ** attempts,
      30000
    );

    attempts++;

    retryTimer = setTimeout(() => {
      retryTimer = null;

      if (
        !stopped &&
        socket &&
        !socket.connected
      ) {
        socket.connect();
      }
    }, delay + Math.random() * 500);
  }

  function connect() {
    if (
      stopped ||
      socket ||
      !desiredIds.length
    ) {
      return;
    }

    const current = socketFactory(
      `${serverUrl}/presence`,
      {
        path: "/socket.io",
        transports: ["websocket", "polling"],
        autoConnect: false,
        reconnection: false,
        forceNew: true,
        withCredentials: false,
        timeout: 15000,
      }
    );

    socket = current;

    publish("connecting");

    function connectionLost() {
      if (stopped || socket !== current) {
        return;
      }

      clearTimers();
      resetSubscription();

      publish("unavailable");

      scheduleReconnect();
    }

    current.on("connect", () => {
      if (stopped || socket !== current) {
        return;
      }

      clearTimers();
      resetSubscription();

      attempts = 0;
      lastSent = 0;

      publish("connecting");

      scheduleSubscription(0);

      renewalTimer = setInterval(() => {
        scheduleSubscription(0);
      }, RENEW_INTERVAL_MS);
    });

    current.on("connect_error", connectionLost);
    current.on("disconnect", connectionLost);

    current.on("presence:snapshot", payload => {
      if (
        stopped ||
        socket !== current ||
        !current.connected ||
        !payload?.statuses ||
        typeof payload.statuses !== "object" ||
        Array.isArray(payload.statuses)
      ) {
        return;
      }

      const next = {};

      for (const [id, status] of Object.entries(
        payload.statuses
      )) {
        if (
          requestedIds.has(id) &&
          desiredIds.includes(id) &&
          normalizePresenceStatus(status)
        ) {
          next[id] = status;
        }
      }

      statuses = next;

      publish("ready");
    });

    current.on("presence:updated", payload => {
      if (
        stopped ||
        socket !== current ||
        !current.connected
      ) {
        return;
      }

      const id = normalizeTutorPresenceId(
        payload?.tutorId
      );

      const status = normalizePresenceStatus(
        payload?.presenceStatus
      );

      if (
        !id ||
        !status ||
        !requestedIds.has(id) ||
        !desiredIds.includes(id) ||
        !Object.hasOwn(statuses, id)
      ) {
        return;
      }

      statuses = {
        ...statuses,
        [id]: status,
      };

      publish("ready");
    });

    current.connect();
  }

  function setTutorIds(values) {
    const next = [...new Set(
      values
        .map(normalizeTutorPresenceId)
        .filter(Boolean)
    )].sort().slice(0, MAX_TUTORS);

    if (
      stopped ||
      next.join(",") === desiredIds.join(",")
    ) {
      return;
    }

    desiredIds = next;

    if (desiredIds.length === 0) {
      closeSocket();
      publish("initial");
      return;
    }

    statuses = Object.fromEntries(
      Object.entries(statuses).filter(
        ([id]) => desiredIds.includes(id)
      )
    );

    publish();

    if (!socket) {
      connect();
    } else {
      scheduleSubscription();
    }
  }

  function stop() {
    stopped = true;

    desiredIds = [];

    closeSocket();
  }

  return {
    setTutorIds,
    stop,
  };
}

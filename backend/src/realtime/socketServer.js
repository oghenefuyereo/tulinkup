"use strict";

const {
  registerTypingEvents
} = require("./typingEvents");

const {
  registerStudentPresenceEvents
} = require("./studentPresenceEvents");


const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const pool = require("../config/db");

const {
  registerPublicPresenceNamespace
} = require("./publicPresenceNamespace");
const {
  tutorPresenceService
} = require("../services/tutorPresenceService");

const {
  studentPresenceService
} = require("../services/studentPresenceService");
const { emailVerificationRequired } = require("../middleware/authMiddleware");
const {
  verifySocketTicket
} = require("./socketTicketService");

let io = null;
let publicPresenceRegistration = null;

// Track consumed tickets until they expire.
const consumedTickets = new Map();
const MAX_CONSUMED_TICKETS = 50000;

// Real-time connection security limits.
const ACCOUNT_RECHECK_INTERVAL_MS = 60 * 1000;
const MAX_CONNECTION_LIFETIME_MS = 15 * 60 * 1000;
const MAX_CONNECTIONS_PER_USER = 5;

const activeConnections = new Map();

function consumeSocketTicket(identity) {
  const now = Math.floor(Date.now() / 1000);

  for (const [ticketId, expiresAt] of consumedTickets) {
    if (expiresAt <= now) {
      consumedTickets.delete(ticketId);
    }
  }

  if (
    identity.expiresAt <= now ||
    consumedTickets.has(identity.ticketId) ||
    consumedTickets.size >= MAX_CONSUMED_TICKETS
  ) {
    throw new Error("Socket ticket unavailable.");
  }

  consumedTickets.set(
    identity.ticketId,
    identity.expiresAt
  );
}

// Initialize Socket.IO using the existing HTTP server.
function initializeSocketServer(
  httpServer,
  frontendUrl,
  {
    publicPresenceEnabled =
      process.env.PUBLIC_PRESENCE_ENABLED === "true",

    studentPresenceEnabled =
      process.env.STUDENT_PRESENCE_ENABLED === "true"
  } = {}
) {
  if (io) {
    throw new Error("Socket.IO server already initialized.");
  }

  const allowedOrigin = new URL(frontendUrl).origin;

  io = new Server(httpServer, {
    path: "/socket.io",

    cors: {
      origin: allowedOrigin,
      methods: ["GET", "POST"],
      credentials: false
    },

    // Restrict browser connections to the approved frontend.
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;

      callback(null, origin === allowedOrigin);
    },

    transports: ["websocket", "polling"],

    // Limit incoming socket payloads to 64 KB.
    maxHttpBufferSize: 64 * 1024,

    pingInterval: 25000,
    pingTimeout: 20000,
    connectTimeout: 10000,

    serveClient: false
  });

  // Authenticate every incoming socket connection.
  io.use(async (socket, next) => {
    try {
      const identity = verifySocketTicket(
        socket.handshake.auth?.ticket
      );

      const result = await pool.query(
        `SELECT id, role, account_status, session_version,
                password_reset_at, email_verified_at,
                EXISTS (
                  SELECT 1
                  FROM public.revoked_auth_sessions
                  WHERE session_digest = $2
                ) AS session_revoked
         FROM public.users
         WHERE id = $1`,
        [identity.userId, identity.sessionDigest]
      );

      const user = result.rows[0];

      if (
        !user ||
        user.account_status !== "active" ||
        user.session_revoked ||
        emailVerificationRequired(user) ||
        user.role !== identity.role ||
        user.session_version !== identity.sessionVersion ||
        !["student", "tutor"].includes(user.role) ||
        identity.expiresAt <= Math.floor(Date.now() / 1000)
      ) {
        throw new Error("Invalid account permissions.");
      }

      // Ticket has already passed signature verification above.
      // Reject pre-reset tickets, including tickets issued in the reset second.
      if (user.password_reset_at) {
        const claims = jwt.decode(socket.handshake.auth.ticket);
        if (!Number.isInteger(claims?.iat) ||
            claims.iat <= Math.floor(new Date(user.password_reset_at).getTime() / 1000)) {
          throw new Error("Socket ticket expired after password reset.");
        }
      }

      // Prevent the same ticket from being used twice.
      consumeSocketTicket(identity);

      socket.data.user = {
        userId: String(user.id),
        role: user.role,
        sessionVersion: user.session_version,
        sessionDigest: identity.sessionDigest,
        sessionExpires: identity.sessionExpires
      };

      return next();
    } catch {
      const error = new Error(
        "Real-time authentication failed."
      );

      error.data = {
        code: "AUTH_REQUIRED"
      };

      return next(error);
    }
  });

  // Assign authenticated users to server-controlled rooms.
  io.on("connection", async (socket) => {
    const { userId, role } = socket.data.user;

    const presenceService =
      role === "tutor"
        ? tutorPresenceService
        : role === "student" && studentPresenceEnabled
          ? studentPresenceService
          : null;

    let connections = activeConnections.get(userId);

    if (!connections) {
      connections = new Set();
      activeConnections.set(userId, connections);
    }

    // Prevent excessive connections from a single account.
    if (connections.size >= MAX_CONNECTIONS_PER_USER) {
      socket.disconnect(true);
      return;
    }

    connections.add(socket.id);

    let accountTimer = null;
    let lifetimeTimer = null;
    let checkingAccount = false;
    let presenceRegistered = false;
    let immediatePresenceDisconnect = false;

    // Release connection resources on disconnect.
    socket.once("disconnect", () => {
      clearInterval(accountTimer);
      clearTimeout(lifetimeTimer);

      connections.delete(socket.id);

      if (presenceRegistered) {
        presenceService.disconnectSocket(
          userId,
          socket.id,
          {
            immediate: immediatePresenceDisconnect ||
              socket.data.sessionRevoked === true
          }
        );

        presenceRegistered = false;
      }

      if (connections.size === 0) {
        activeConnections.delete(userId);
      }
    });

    // Periodically verify that the account remains authorized.
    async function revalidateAccount() {
      if (!socket.connected || checkingAccount) {
        return;
      }

      checkingAccount = true;

      try {
        const result = await pool.query(
          `SELECT id, role, account_status, session_version,
                password_reset_at, email_verified_at,
                EXISTS (
                  SELECT 1
                  FROM public.revoked_auth_sessions
                  WHERE session_digest = $2
                ) AS session_revoked
           FROM public.users
           WHERE id = $1`,
          [userId, socket.data.user.sessionDigest]
        );

        const user = result.rows[0];

        if (
          !user ||
          user.account_status !== "active" ||
          user.session_revoked ||
          socket.data.user.sessionExpires <=
            Math.floor(Date.now() / 1000) ||
          emailVerificationRequired(user) ||
          user.role !== role ||
          user.session_version !== socket.data.user.sessionVersion
        ) {
          immediatePresenceDisconnect = true;
          socket.disconnect(true);
        }
      } catch {
        // Fail closed when authorization cannot be verified.
        immediatePresenceDisconnect = true;
        socket.disconnect(true);
      } finally {
        checkingAccount = false;
      }
    }

    try {
      await socket.join(`user:${userId}`);

      if (!socket.connected) {
        return;
      }

      accountTimer = setInterval(
        revalidateAccount,
        ACCOUNT_RECHECK_INTERVAL_MS
      );

      const remainingSessionMs =
        socket.data.user.sessionExpires * 1000 -
        Date.now();

      lifetimeTimer = setTimeout(() => {
        if (
          socket.data.user.sessionExpires <=
            Math.floor(Date.now() / 1000)
        ) {
          immediatePresenceDisconnect = true;
        }

        socket.disconnect(false);
      }, Math.max(0, Math.min(
        MAX_CONNECTION_LIFETIME_MS,
        remainingSessionMs
      )));

      await revalidateAccount();

      if (!socket.connected) {
        return;
      }

      // Register authorized typing events.
      registerTypingEvents(io, socket);

      if (studentPresenceEnabled) {
        registerStudentPresenceEvents(socket, {
          database: pool,
          presence: studentPresenceService
        });
      }

      // Register presence only after authentication
      // and account revalidation.
      if (presenceService && socket.connected) {
        presenceService.connectSocket(
          userId,
          socket.id
        );

        presenceRegistered = true;
      }

      socket.emit("realtime:ready", {
        connected: true
      });
    } catch {
      socket.disconnect(true);
    }
  });

  // Public presence does not share private authentication
  // handlers or private messaging rooms.
  if (publicPresenceEnabled) {
    publicPresenceRegistration =
      registerPublicPresenceNamespace(io, {
        database: pool,
        presence: tutorPresenceService
      });

    httpServer.once("close", () => {
      publicPresenceRegistration?.dispose();
      publicPresenceRegistration = null;
    });

    console.log(
      "TuLinkUp public presence namespace initialized."
    );
  }

  if (studentPresenceEnabled) {
    console.log("TuLinkUp private student presence initialized.");
  }

  console.log("TuLinkUp real-time server initialized.");

  return io;
}

// Disconnect only the revoked authentication session.
function disconnectAuthSession(userId, sessionDigest) {
  if (!io) {
    return;
  }

  for (const socket of io.sockets.sockets.values()) {
    const identity = socket.data.user;

    if (
      identity?.userId === String(userId) &&
      identity.sessionDigest === sessionDigest
    ) {
      socket.data.sessionRevoked = true;
      socket.disconnect(false);
    }
  }
}

// Invalidate public status visibility after eligibility changes.
function notifyTutorEligibilityChanged(userId) {
  publicPresenceRegistration?.invalidateTutor(userId);
}

// Revalidate existing account connections after committed changes.
// Preserve newer valid sessions rather than blindly disconnecting
// every socket associated with the user.
async function refreshAccountConnections(
  userId,
  { invalidatePublic = false } = {}
) {
  const id = String(userId);

  if (invalidatePublic) {
    notifyTutorEligibilityChanged(id);
  }

  if (!io) {
    return;
  }

  const sockets = [...io.sockets.sockets.values()]
    .filter(socket => socket.data.user?.userId === id);

  if (sockets.length === 0) {
    return;
  }

  const result = await pool.query(
    `SELECT id, role, account_status,
            session_version, email_verified_at
     FROM public.users
     WHERE id = $1`,
    [id]
  );

  const current = result.rows[0];

  for (const socket of sockets) {
    if (!socket.connected) {
      continue;
    }

    const identity = socket.data.user;

    // A newer session must not be disconnected using
    // an older account-version snapshot.
    if (
      current &&
      identity.sessionVersion > current.session_version
    ) {
      continue;
    }

    if (
      !current ||
      current.account_status !== "active" ||
      current.role !== identity.role ||
      current.session_version !== identity.sessionVersion ||
      emailVerificationRequired(current)
    ) {
      socket.data.sessionRevoked = true;
      socket.disconnect(false);
    }
  }
}

// Retrieve the initialized Socket.IO instance.
function getSocketServer() {
  if (!io) {
    throw new Error("Socket.IO server is not initialized.");
  }

  return io;
}

module.exports = {
  initializeSocketServer,
  getSocketServer,
  disconnectAuthSession,
  notifyTutorEligibilityChanged,
  refreshAccountConnections
};

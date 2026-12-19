
require("dotenv").config();

const express = require("express");
const http = require("node:http");
const { initializeSocketServer } = require("./realtime/socketServer");
const cors = require("cors");
const pool = require("./config/db");

const {
  createLiveKitPresenceService
} = require("./services/liveKitPresenceService");

const {
  createLiveKitStudentPresenceService
} = require("./services/liveKitStudentPresenceService");

const {
  createTutorPresenceWorker
} = require("./workers/tutorPresenceWorker");

const {
  getDiditConfig,
} = require("./config/didit");

const {
  createDiditWebhookWorker,
} = require("./workers/diditWebhookWorker");
const { createSessionReminderWorker } = require("./workers/sessionReminderWorker");
const { createLiveKitWebhookRouter } = require("./routes/liveKitWebhookRoutes");
const { createBookingEmailWorker } = require("./workers/bookingEmailWorker");
const { createAccountEmailWorker } = require("./workers/accountEmailWorker");

const { handleStripeWebhook } = require("./controllers/stripeWebhookController");

// Routes for the main features of TuLinkUp.
const authRoutes = require("./routes/authRoutes");
const tutorRoutes = require("./routes/tutorRoutes");
const tutorVerificationRoutes = require("./routes/tutorVerificationRoutes");
const tutorApplicationRoutes = require("./routes/tutorApplicationRoutes");
const profileRoutes = require("./routes/profileRoutes");
const bookingRoutes = require("./routes/bookingRoutes");
const availabilityRoutes = require("./routes/availabilityRoutes");
const mediaRoutes = require("./routes/mediaRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const subjectRoutes = require("./routes/subjectRoutes");
const tagRoutes = require("./routes/tagRoutes");
const tutorProfileRoutes = require("./routes/tutorProfileRoutes");
const userRoutes = require("./routes/userRoutes");

// Routes for group classes, live sessions, and payments.
const groupClassRoutes = require("./routes/groupClassRoutes");
const liveSessionRoutes = require("./routes/liveSessionRoutes");
const stripeConnectRoutes = require("./routes/stripeConnectRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const messagingRoutes = require("./routes/messagingRoutes");
const realtimeRoutes = require("./routes/realtimeRoutes");

const app = express();
const PORT = process.env.PORT || 5001;
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";
const { createMeetingTransactions, createMeetingsService } = require("./services/meetingsService");
const { createMeetingRoomService, createMeetingRoomWorker, meetingsEnabled, meetingRoomNamespace } = require("./services/meetingRoomService");
const { createMeetingRoutes } = require("./routes/meetingRoutes");
const {meetingNotificationsEnabled,createMeetingNotificationService,createMeetingNotificationWorker}=require("./services/meetingNotificationService");
const meetingTransact = createMeetingTransactions({
  database: pool,
  transactions: require("./services/bookingTransactionService"),
  scope: new URL(FRONTEND_URL).origin,
  notificationsEnabled: meetingNotificationsEnabled,
});
const meetingRooms = createMeetingRoomService({ database: pool, transact: meetingTransact, courseScope:new URL(FRONTEND_URL).origin });
const meetingRoomWorker = createMeetingRoomWorker({ roomService: meetingRooms });
const meetingNotificationService=createMeetingNotificationService({transact:meetingTransact,frontendUrl:FRONTEND_URL});
const meetingNotificationWorker=createMeetingNotificationWorker({service:meetingNotificationService});
const partnerships = require("./services/institutionPartnerships").createPartnerships({db:pool,origin:new URL(FRONTEND_URL).origin});
const institutionPortal = require("./services/institutionPortal").createPortal({db:pool,origin:new URL(FRONTEND_URL).origin});
const {createRecruitment,mountRecruitment}=require("./services/recruitment");
const recruitment=createRecruitment({db:pool,origin:new URL(FRONTEND_URL).origin});
const onboarding = require("./services/institutionOnboarding").createOnboarding({db:pool,origin:new URL(FRONTEND_URL).origin});
const demos = require("./services/institutionDemos").createDemos({db:pool,origin:new URL(FRONTEND_URL).origin});


// Allow requests from the TuLinkUp frontend.
app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);

// Stripe needs the original request body to verify webhook events.
// This must come before express.json().
app.post(
  "/api/payments/webhook",
  express.raw({
    type: "application/json",
    limit: "256kb",
  }),
  handleStripeWebhook
);

// Register Didit with dedicated JSON parsing and error handling.
app.use(
  "/api/verifications/didit",
  require("./routes/diditWebhookRoutes")
);

// Classroom presence can be enabled independently.
const liveKitPresenceEnabled =
  process.env.LIVEKIT_PRESENCE_ENABLED === "true";

const liveKitPresenceService = liveKitPresenceEnabled
  ? createLiveKitPresenceService({
      database: pool,
      roomService: require("./config/livekit").roomService,
      studentRoomPresence:
        process.env.STUDENT_PRESENCE_ENABLED === "true"
          ? createLiveKitStudentPresenceService({
              database: pool
            })
          : null
    })
  : null;

const tutorPresenceWorker = liveKitPresenceService
  ? createTutorPresenceWorker({
      service: liveKitPresenceService,
      intervalMs: 60000
    })
  : null;

// LiveKit signatures cover the raw request body.
app.use(
  "/api/live-sessions/webhook",
  createLiveKitWebhookRouter(
    pool,
    undefined,
    liveKitPresenceService,
    meetingRoomNamespace() ? meetingRooms : null, demos, recruitment
  )
);

// Allow Express to read JSON sent from the frontend.

// Mux webhook signatures require the original request body.

const {
  createMuxWebhookController
} = require("./controllers/muxWebhookController");

const {
  createMuxWebhookProcessor
} = require("./services/muxWebhookProcessor");

const muxWebhookProcessor = createMuxWebhookProcessor({
  database: pool
});

app.post(
  "/api/webhooks/mux",
  express.raw({
    type: "application/json",
    limit: "1mb",
    inflate: false
  }),
  createMuxWebhookController({
    processor: muxWebhookProcessor
  })
);

app.use(express.json({ limit: "1mb" }));

// Check that the backend is running.
app.get("/api", (req, res) => {
  res.json({
    success: true,
    message: "TuLinkUp Backend API is running!",
  });
});

// Another simple way to check if the server is working.
app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: "healthy",
    service: "TuLinkUp Backend API",
    timestamp: new Date().toISOString(),
  });
});

// Health check using the API path.
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    status: "healthy",
    service: "TuLinkUp Backend API",
    timestamp: new Date().toISOString(),
  });
});

// Check if the backend can connect to Supabase.
app.get("/api/db-test", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT NOW() AS current_time"
    );

    res.json({
      success: true,
      message: "TuLinkUp connected to Supabase!",
      database_time: result.rows[0].current_time,
    });
  } catch (error) {
    console.error("Database connection error:", error.message);

    res.status(500).json({
      success: false,
      message: "Database connection failed",
    });
  }
});

// Connect the routes to their API paths.
app.use("/api/auth", authRoutes);

// Register protected administrator endpoints.
require("./routes/institutionRoutes").mountPartnerships(app,partnerships,demos,onboarding,institutionPortal);
mountRecruitment(app,recruitment);
app.use("/api/notifications", require("./routes/inAppNotificationRoutes"));
const {createPlatformAnnouncements,createAnnouncementWorker}=require("./services/platformAnnouncements");
const platformAnnouncements=createPlatformAnnouncements({db:pool,scope:new URL(FRONTEND_URL).origin});
const announcementWorker=createAnnouncementWorker({service:platformAnnouncements});
app.use("/api/platform-announcements",require("./routes/platformAnnouncementRoutes").createPlatformAnnouncementRoutes({
  service:platformAnnouncements,...require("./middleware/authMiddleware"),requireSuperAdmin:require("./middleware/adminMiddleware").requireSuperAdmin
}));
app.post("/api/meetings/email-invitation/stop", require("./routes/meetingEmailStopRoute").createMeetingEmailStopHandler({service:meetingNotificationService}));
app.use("/api/meetings", createMeetingRoutes({
  service: createMeetingsService({ transact: meetingTransact }),
  rooms: meetingRooms,
  invitations: require("./services/meetingInvitationService").createMeetingInvitationService({ transact: meetingTransact, frontendUrl: FRONTEND_URL, queueNotifications: meetingNotificationsEnabled }),
  protect: require("./middleware/authMiddleware").protect,
}));
// Course media has a separate owner-bound lifecycle and storage bucket.
const courseContentService=require("./services/courseContentService").createCourseContentService({
  database:pool, storage:require("./config/supabase").storage, scope:new URL(FRONTEND_URL).origin
});
app.use("/api/admin/course-moderation",require("./routes/adminCourseRoutes").createAdminCourseRoutes({
  service:require("./services/adminCourseService").createAdminCourseService({scope:new URL(FRONTEND_URL).origin,signMedia:courseContentService.signAdminMedia}),
  protect:require("./middleware/authMiddleware").protect,requireSuperAdmin:require("./middleware/adminMiddleware").requireSuperAdmin
}));
app.use("/api/admin", require("./routes/adminRoutes"));
app.get("/api/verify-course/:id", require("./routes/courseVerification").verification(courseContentService));
const courseMediaWorker=require("./workers/courseMediaWorker").createCourseMediaWorker({service:courseContentService});
// Course authoring uses the existing verified tutor account.
app.use("/api/courses", require("./routes/courseRoutes").createCourseRoutes({
  service: require("./services/courseDraftService").createCourseDraftService({database: pool}),
  content:courseContentService,rawPdf:express.raw({type:"application/pdf",limit:"3mb",inflate:false}),
  protect: require("./middleware/authMiddleware").protect,
}));
app.use("/api/tutors", tutorRoutes);
app.use("/api/tutor-verifications", tutorVerificationRoutes);
app.use("/api/tutor-applications", tutorApplicationRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/community", require("./routes/communityPostRoutes"));
app.use("/api/sharing",require("./routes/contentSharingRoutes").createContentSharingRoutes({
 service:require("./services/contentSharing").createContentSharing({db:pool,scope:new URL(FRONTEND_URL).origin}),
 ...require("./middleware/authMiddleware"),requireSuperAdmin:require("./middleware/adminMiddleware").requireSuperAdmin
}));
app.use("/api/bookings", bookingRoutes);
app.use("/api/availability", availabilityRoutes);
app.use("/api/media", mediaRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/subjects", subjectRoutes);
app.use("/api/tags", tagRoutes);
app.use("/api/tutor-profiles", tutorProfileRoutes);
app.use("/api/users", userRoutes);

// Group classes and live tutoring sessions.
app.use("/api/group-classes", groupClassRoutes);
app.use("/api/live-sessions", liveSessionRoutes);

// Stripe Connect and payment routes.
app.use("/api/stripe-connect", stripeConnectRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/messages", messagingRoutes);
app.use("/api/realtime", realtimeRoutes);

// Return a 404 response if the requested route does not exist.
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// Handle errors so the server does not return unnecessary details to users.
app.use((error, req, res, next) => {
  // Body parsing errors can carry the raw request, including credentials.
  console.error("API request failed.");

  // Delegate errors when a response has already started.
  if (res.headersSent) {
    return next(error);
  }

  if (error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      success: false,
      message: "Uploaded file is too large.",
    });
  }

  if (error.name === "MulterError") {
    return res.status(400).json({
      success: false,
      message: "Invalid file upload.",
    });
  }

  // Let the user know if the JSON they sent is invalid.
  if (
    error instanceof SyntaxError &&
    error.status === 400 &&
    "body" in error
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON request body.",
    });
  }

  if (error.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Request body is too large.",
    });
  }

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

// Configure the optional Didit background worker.
const diditConfig = getDiditConfig();

if (diditConfig.enabled && !diditConfig.applicationId) {
  throw new Error("Didit application configuration is incomplete.");
}

const diditWorker = diditConfig.enabled
  ? createDiditWebhookWorker()
  : null;

const bookingEmailWorker = process.env.EMAIL_ENABLED === "true"
  ? createBookingEmailWorker()
  : null;

const sessionReminderWorker = createSessionReminderWorker();
const accountEmailWorker = createAccountEmailWorker();

// Start the TuLinkUp backend.
const server = http.createServer(app);

// Attach real-time messaging to the shared HTTP server.
const io = initializeSocketServer(server, FRONTEND_URL);

const {
  startCampusCleanupWorker,
  stopCampusCleanupWorker,
} = require("./services/campusCleanupService");

const {
  createCampusClassroomWorker
} = require("./workers/campusClassroomWorker");

const campusClassroomWorker = createCampusClassroomWorker();

const {
  createCommunityVideoCleanupWorker
} = require("./workers/communityVideoCleanupWorker");

const communityVideoCleanupWorker = (
  process.env.COMMUNITY_VIDEOS_ENABLED === "true" ||
  process.env.COMMUNITY_VIDEO_CLEANUP_ENABLED === "true"
)
  ? createCommunityVideoCleanupWorker({
      database: pool,
      intervalMs: 60000
    })
  : null;


const SHUTDOWN_TIMEOUT_MS = 25000;

let shuttingDown = false;

// Stop background processing and release server resources.
async function shutdown(signal, exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log("TuLinkUp shutdown initiated.", { signal });

  // Prevent indefinitely blocked shutdown operations.
  const deadline = setTimeout(() => {
    console.error("TuLinkUp shutdown deadline exceeded.");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  try {
    // Stop claiming new verification events.
    const workerStopped = diditWorker
      ? diditWorker.stop()
      : Promise.resolve();

    // Socket.IO closes its connections and attached HTTP server.
    const serverClosed = new Promise((resolve, reject) => {
      io.close(error => {
        if (
          error &&
          error.code !== "ERR_SERVER_NOT_RUNNING"
        ) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    // Allow existing HTTP requests and worker processing to finish.
    await Promise.all([
      workerStopped,
      bookingEmailWorker?.stop(),
      accountEmailWorker.stop(),
      sessionReminderWorker.stop(),
      tutorPresenceWorker?.stop(),
      stopCampusCleanupWorker(),
      campusClassroomWorker.stop(),
      meetingRoomWorker.stop(),
      meetingNotificationWorker.stop(),
      partnerships.stop(),
      recruitment.stop(),
      demos.stop(),
      communityVideoCleanupWorker?.stop(),
      courseMediaWorker.stop(),
      announcementWorker.stop(),
      serverClosed,
    ]);

    // Release database connections after active work finishes.
    await pool.end();

    clearTimeout(deadline);

    console.log("TuLinkUp shutdown completed.");

    process.exit(exitCode);
  } catch {
    clearTimeout(deadline);

    console.error("TuLinkUp graceful shutdown failed.");

    process.exit(1);
  }
}

// Handle termination requests from the hosting environment.
process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

// Handle HTTP server failures without exposing sensitive data.
server.on("error", () => {
  console.error("TuLinkUp HTTP server error.");

  void shutdown("server_error", 1);
});

// Start the shared HTTP and Socket.IO server.
async function start() {
  const { rows: [schema] } = await pool.query(`
    SELECT to_regclass('public.admin_access') IS NOT NULL
      AND to_regclass('public.revoked_auth_sessions') IS NOT NULL
      AND to_regclass('public.admin_mfa_sessions') IS NOT NULL
      AND to_regprocedure('public.effective_administrator_permissions(bigint)') IS NOT NULL
      AND to_regclass('public.account_email_limits') IS NOT NULL
      AND to_regprocedure('public.set_administrator_permissions(bigint,integer,text,bigint,integer,text[])') IS NOT NULL
      AS ready
  `);
  if (!schema.ready) throw new Error("Required authentication migrations are missing.");
  if (meetingsEnabled() || meetingRoomNamespace()) {
    const { rows: [meetingsSchema] } = await pool.query(
      "SELECT to_regprocedure('public.meeting_room_action(bigint,uuid,text)') IS NOT NULL AND to_regprocedure('public.meeting_book_appointment(bigint,text,bigint,timestamp with time zone,integer)') IS NOT NULL AS ready"
    );
    if (!meetingsSchema.ready) throw new Error("Required Meetings migrations are missing.");
  }
  if (meetingsEnabled() && process.env.MEETINGS_VIDEO_ENABLED === "true" && !meetingRoomNamespace()) {
    throw new Error("Meetings room namespace is missing or invalid.");
  }
  if (shuttingDown) return;
  if (require("./services/adminManagementService").invitationsEnabled()) {
    server.listen(PORT, "127.0.0.1", startWorkers);
  } else {
    server.listen(PORT, startWorkers);
  }
}

function startWorkers() {
  if (shuttingDown) {
    return;
  }

  console.log(`TuLinkUp API listening on port ${PORT}`);
  console.log(`Frontend: ${FRONTEND_URL}`);

  sessionReminderWorker.start();
  announcementWorker.start();
  accountEmailWorker.start();
  startCampusCleanupWorker();
  campusClassroomWorker.start();
  meetingRoomWorker.start();
  meetingNotificationWorker.start();
  partnerships.start();
  recruitment.start();
  demos.start();
  console.log("Institution demo worker started.");
  console.log("Institution partnership worker started.");
  if(process.env.COURSES_ENABLED==="true"){courseMediaWorker.start();console.log("Course media worker started.");}
  if(meetingNotificationsEnabled())console.log("Meeting notification worker started.");

  if (communityVideoCleanupWorker) {
    communityVideoCleanupWorker.start();

    console.log("Community video cleanup worker started.");
  }


  if (tutorPresenceWorker) {
    try {
      tutorPresenceWorker.start();
      console.log("Tutor presence worker started.");
    } catch {
      console.error("Tutor presence worker startup failed.");
      void shutdown("presence_worker_startup_error", 1);
      return;
    }
  } else {
    console.log("LiveKit presence worker disabled.");
  }

  if (bookingEmailWorker) {
    bookingEmailWorker.start();
    console.log("Booking email worker started.");
  } else {
    console.log("Booking email worker disabled.");
  }

  if (diditWorker) {
    try {
      diditWorker.start();

      console.log("Didit background worker started.");
    } catch {
      console.error("Didit background worker startup failed.");

      void shutdown("worker_startup_error", 1);
    }
  } else {
    console.log("Didit background worker disabled.");
  }
}

void start().catch(() => {
  console.error("TuLinkUp API startup requires a reachable database with the RBAC security migrations.");
  void shutdown("schema_startup_error", 1);
});

server.on("close", () => {
  console.log("TuLinkUp server was closed.");
});

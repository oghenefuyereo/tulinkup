"use strict";

// Import Express.
const express = require("express");

// Import authentication and authorization middleware.
const { protect } = require("../middleware/authMiddleware");
const { requireAdmin } = require("../middleware/adminMiddleware");

// Import administrator controller functions.
const {
  getAdminDashboard,
  getAdminUsers,
  getAdminUserById,
  getAdminStudents,
  getAdminTutors
} = require("../controllers/adminController");

// Create the administrator router.
const router = express.Router();

// Protect every administrator endpoint.
router.use(protect, requireAdmin);

// Administrator dashboard endpoint.
router.get("/dashboard", getAdminDashboard);

// Administrator user listing endpoint.
router.get("/users", getAdminUsers);
router.get("/users/:id", getAdminUserById);

// Export the administrator router.
router.get("/students", getAdminStudents);
router.get("/tutors", getAdminTutors);

const {
  getAdminAuditLogs,
} = require("../controllers/adminAuditController");

router.get("/audit-logs", getAdminAuditLogs);

const {
  changeTutorApproval,
} = require("../controllers/adminTutorApprovalController");

// Allow administrators to approve or reject tutor profiles.
router.patch(
  "/tutors/:profileId/approval",
  changeTutorApproval
);

const {
  changeAccountStatus,
} = require("../controllers/adminAccountStatusController");

// Allow administrators to manage student and tutor account status.
router.patch(
  "/users/:userId/status",
  changeAccountStatus
);

const {
  getAdminBookings,
  getAdminGroupClasses,
} = require("../controllers/adminMonitoringController");

// Allow administrators to monitor tutoring activity.
router.get("/bookings", getAdminBookings);
router.get("/group-classes", getAdminGroupClasses);

const {
  getAdminPlatformSettings,
} = require("../controllers/adminPlatformSettingsController");

// Allow administrators to review the current platform configuration.
router.get("/settings", getAdminPlatformSettings);


// Administrator message reporting and moderation.
const {
  getAdminMessageReportStatistics,
  getAdminMessageReports,
  getAdminMessageReportById,
  changeAdminMessageReportStatus,
} = require("../controllers/adminMessageReportController");

// Register the static statistics route before the ID route.
router.get(
  "/message-reports/statistics",
  getAdminMessageReportStatistics
);

router.get(
  "/message-reports",
  getAdminMessageReports
);

router.get(
  "/message-reports/:id",
  getAdminMessageReportById
);

router.patch(
  "/message-reports/:id/status",
  changeAdminMessageReportStatus
);

const background = require("../controllers/backgroundVerificationController");
router.get("/background-verifications", background.listReviews);
router.post("/background-verifications/:id/:action", background.review);

module.exports = router;

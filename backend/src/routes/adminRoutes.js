"use strict";

// Import Express.
const express = require("express");

// Import authentication and authorization middleware.
const { protect } = require("../middleware/authMiddleware");
const { requireAdmin, requirePermission, requireSuperAdmin } = require("../middleware/adminMiddleware");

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
router.get("/dashboard", requirePermission("overview.read"), getAdminDashboard);

// Administrator user listing endpoint.
router.get("/users", requirePermission("users.read"), getAdminUsers);
router.get("/users/:id", requirePermission("users.read"), getAdminUserById);

// Export the administrator router.
router.get("/students", requirePermission("users.read"), getAdminStudents);
router.get("/tutors", requirePermission("users.read", "tutors.read"), getAdminTutors);

const {
  getAdminAuditLogs,
} = require("../controllers/adminAuditController");

router.get("/audit-logs", requirePermission("audit.read"), getAdminAuditLogs);

const {
  getApplications: getCampusVolunteerApplications,
  changeApplicationStatus: changeCampusVolunteerStatus,
  getReviewHistory: getCampusVolunteerReviewHistory,
} = require("../controllers/adminCampusVolunteerController");

router.get(
  "/campus/volunteer-applications",
  requirePermission("users.read", "tutors.read"),
  getCampusVolunteerApplications
);

router.patch(
  "/campus/volunteer-applications/:applicationId/decision",
  requirePermission("tutors.approve"),
  changeCampusVolunteerStatus
);

router.get(
  "/campus/volunteer-applications/:applicationId/review-history",
  requirePermission("tutors.read", "audit.read"),
  getCampusVolunteerReviewHistory
);

const {
  changeTutorApproval,
} = require("../controllers/adminTutorApprovalController");

// Allow administrators to approve or reject tutor profiles.
router.patch(
  "/tutors/:profileId/approval",
  requirePermission("tutors.approve"), changeTutorApproval
);

const {
  changeAccountStatus,
} = require("../controllers/adminAccountStatusController");

// Allow administrators to manage student and tutor account status.
router.patch(
  "/users/:userId/status",
  requirePermission("users.status"), changeAccountStatus
);

const {
  getAdminBookings,
  getAdminGroupClasses,
} = require("../controllers/adminMonitoringController");

// Allow administrators to monitor tutoring activity.
router.get("/bookings", requirePermission("bookings.read"), getAdminBookings);
router.get("/group-classes", requirePermission("classes.read"), getAdminGroupClasses);

const {
  getAdminPlatformSettings,
  changeAdminPricing,
} = require("../controllers/adminPlatformSettingsController");

// Allow administrators to review the current platform configuration.
router.get("/settings", requirePermission("settings.read"), getAdminPlatformSettings);
router.patch("/settings", requireSuperAdmin, changeAdminPricing);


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
  requirePermission("reports.read"), getAdminMessageReportStatistics
);

router.get(
  "/message-reports",
  requirePermission("reports.read"), getAdminMessageReports
);

router.get(
  "/message-reports/:id",
  requirePermission("reports.read"), getAdminMessageReportById
);

router.patch(
  "/message-reports/:id/status",
  requirePermission("reports.moderate"), changeAdminMessageReportStatus
);

const background = require("../controllers/backgroundVerificationController");
router.get("/background-verifications", requirePermission("verification.read"), background.listReviews);
router.post("/background-verifications/:id/:action", requirePermission("verification.review"), background.review);

const management = require("../controllers/adminManagementController");
router.get("/administrators", requireSuperAdmin, management.list);
router.post("/administrator-invitations", requireSuperAdmin, management.invite);
router.delete("/administrator-invitations/:id", requireSuperAdmin, management.revokeInvite);
router.patch("/administrators/:id", requireSuperAdmin, management.changeAdministrator);
router.post("/administrator-invitations/:id/resend", requireSuperAdmin, management.resendInvite);
router.post("/administrator-roles", requireSuperAdmin, management.createRole);
router.patch("/administrator-roles/:id", requireSuperAdmin, management.updateRole);
router.post("/administrator-roles/:id/retire", requireSuperAdmin, management.retireRole);
router.post("/administrators/:id/access", requireSuperAdmin, management.manageStaff);
router.get("/security-events", requirePermission("audit.read"), management.securityEvents);

const { getSubmittedApplication } = require("../controllers/adminTutorApplicationController");
router.get("/tutor-applications/:applicationId", requirePermission("tutors.read"), requirePermission("verification.read"), getSubmittedApplication);
router.get("/tutor-applications/by-tutor/:tutorUserId", requirePermission("tutors.read"), requirePermission("verification.read"), getSubmittedApplication);

const { getTutorProfileReview } = require("../controllers/adminTutorProfileReviewController");
router.get("/tutor-profile-review/:tutorUserId", requirePermission("tutors.read"), requirePermission("verification.read"), getTutorProfileReview);

const { getTutorIdentityReview } = require("../controllers/adminTutorIdentityReviewController");
router.get("/tutor-identity-review/:tutorUserId", requirePermission("tutors.read"), requirePermission("verification.read"), getTutorIdentityReview);

const { getTutorBackgroundReview } = require("../controllers/adminTutorBackgroundReviewController");
router.get("/tutor-background-review/:tutorUserId", requirePermission("tutors.read"), requirePermission("verification.read"), getTutorBackgroundReview);

const { postPrivateNote } = require("../controllers/adminTutorPrivateNotesController");
router.post("/tutor-applications/:applicationId/private-notes", requirePermission("tutors.read"), requirePermission("verification.read"), requirePermission("verification.review"), postPrivateNote);

const { getReviewHistory } = require("../controllers/adminTutorReviewHistoryController");
router.get("/tutor-applications/:applicationId/review-history", requirePermission("tutors.read"), requirePermission("verification.read"), requirePermission("verification.review"), getReviewHistory);

const { postInformationRequest } = require("../controllers/adminTutorInformationRequestController");
router.post("/tutor-applications/:applicationId/information-request", requirePermission("tutors.read"), requirePermission("verification.read"), requirePermission("verification.review"), postInformationRequest);

module.exports = router;

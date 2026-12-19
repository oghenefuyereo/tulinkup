
// Import Express to create routes for managing user profiles.
const express = require("express");

// Import the middleware that checks whether a user is logged in.
const { protect } = require("../middleware/authMiddleware");

// Import the function that handles profile updates.
const { updateProfile, getEducatorProfile } = require("../controllers/profileController");

// Create a router to handle profile requests.
const router = express.Router();

// Protected route to allow logged-in users to update their profiles.
router.put("/", protect, updateProfile);
router.get("/educator", protect, getEducatorProfile);

 // Manage authenticated student learning profiles.
const {
  getStudentProfile,
  updateStudentProfile,
} = require("../controllers/studentProfileController");

router.get("/student", protect, getStudentProfile);
router.put("/student", protect, updateStudentProfile);


// Export the router so it can be used in the main server.
const {
  getStudentPresencePreference,
  updateStudentPresencePreference
} = require("../controllers/studentPresencePreferenceController");

router.get(
  "/student/presence",
  protect,
  getStudentPresencePreference
);

router.put(
  "/student/presence",
  protect,
  updateStudentPresencePreference
);


const {
  getStudentCommunityPreferences,
  updateStudentCommunityPreferences
} = require("../controllers/studentCommunityPreferenceController");

router.get(
  "/student/community",
  protect,
  getStudentCommunityPreferences
);

router.put(
  "/student/community",
  protect,
  updateStudentCommunityPreferences
);


const {
  discoverCommunityStudents
} = require("../controllers/studentCommunityDiscoveryController");

router.get(
  "/student/community/discover",
  protect,
  discoverCommunityStudents
);

const {
  recommendCommunityStudents
} = require("../controllers/studentCommunityRecommendationController");

router.get(
  "/student/community/recommendations",
  protect,
  recommendCommunityStudents
);


const {
  listCommunityFollows,
  actOnCommunityFollow
} = require("../controllers/studentCommunityFollowController");

router.get(
  "/student/community/follows",
  protect,
  listCommunityFollows
);

router.post(
  "/student/community/follows",
  protect,
  actOnCommunityFollow
);


const {
  getCommunityStudentProfile
} = require("../controllers/studentCommunityProfileController");

router.get(
  "/student/community/profiles/:userId",
  protect,
  getCommunityStudentProfile
);

router.use("/campus", require("./campusRoutes"));

module.exports = router;

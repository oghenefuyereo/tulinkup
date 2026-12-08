

const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  getTutorProfiles,
  getTutorProfileBySlug,
  createTutorProfile,
  updateTutorProfile,
  deleteTutorProfile,
} = require("../controllers/tutorProfileController");


const router = express.Router();

// Public tutor profile listing.
router.get("/", getTutorProfiles);

// Find a public tutor profile by slug.
router.get("/:slug", getTutorProfileBySlug);

// Create a tutor profile (authenticated).
router.post("/", protect, createTutorProfile);

// Update a tutor's own profile (authenticated).
router.put("/:id", protect, updateTutorProfile);

// Delete a tutor's own profile (authenticated).
router.delete("/:id", protect, deleteTutorProfile);


module.exports = router;

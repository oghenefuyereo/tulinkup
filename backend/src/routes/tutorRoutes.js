

const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  getMyTutorProfile,
  getTutors,
  getTutorBySlug,
  getTutorExtras,
} = require("../controllers/tutorController");


const router = express.Router();

// Private tutor dashboard profile.
router.get("/me/profile", protect, getMyTutorProfile);

// Public tutor marketplace.
router.get("/", getTutors);

// Public tutor availability and reviews.
router.get("/:slug/extras", getTutorExtras);

// Public individual tutor profile.
router.get("/:slug", getTutorBySlug);


module.exports = router;

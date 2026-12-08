

const express = require("express");


const { requirePermission } = require("../middleware/adminMiddleware");
const { protect } = require("../middleware/authMiddleware");


const {
  getTutorReviews,
  createReview,
  updateReview,
  deleteReview,
} = require("../controllers/reviewController");


const router = express.Router();

// Public tutor reviews.
router.get("/tutor/:tutorId", getTutorReviews);

// Submit a review as an authenticated student.
router.post("/", protect, createReview);

// Update a student's own review (authenticated).
router.put("/:id", protect, updateReview);

// Delete a review as an administrator.
router.delete("/:id", protect, requirePermission("reviews.delete"), deleteReview);


module.exports = router;

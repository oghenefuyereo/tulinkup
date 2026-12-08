

const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  getMyAvailability,
  createAvailability,
  updateAvailability,
  deleteAvailability,
  getTutorAvailability,
} = require("../controllers/availabilityController");


const router = express.Router();

// Public tutor availability.
router.get("/tutor/:tutorId", getTutorAvailability);

// List the authenticated tutor's availability.
router.get("/me", protect, getMyAvailability);

// Create an availability slot (authenticated).
router.post("/", protect, createAvailability);

// Update an availability slot (authenticated).
router.put("/:id", protect, updateAvailability);

// Delete an availability slot (authenticated).
router.delete("/:id", protect, deleteAvailability);


module.exports = router;

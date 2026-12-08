

const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  getBookings,
  createBooking,
  updateBookingStatus,
} = require("../controllers/bookingController");


const router = express.Router();

// List bookings for the authenticated user.
router.get("/", protect, getBookings);

// Create a booking (authenticated).
router.post("/", protect, createBooking);

// Update booking status (authenticated).
router.patch("/:id/status", protect, updateBookingStatus);


module.exports = router;


const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  startSession,
  joinSession,
  endSession,
  getSessionStatus,
} = require("../controllers/liveSessionController");


const router = express.Router();

// Start a classroom as an authorized tutor.
router.post("/start", protect, startSession);

// Join a classroom as an authorized participant.
router.post("/join", protect, joinSession);

// End a classroom as the assigned tutor.
router.post("/end", protect, endSession);

// Get classroom status.
router.get("/:type/:id", protect, getSessionStatus);


module.exports = router;
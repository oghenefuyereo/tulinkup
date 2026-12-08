

const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const { updateProfile } = require("../controllers/profileController");


const router = express.Router();

// Update the authenticated user's profile.
router.put("/", protect, updateProfile);

 // Manage authenticated student learning profiles.
const {
  getStudentProfile,
  updateStudentProfile,
} = require("../controllers/studentProfileController");

router.get("/student", protect, getStudentProfile);
router.put("/student", protect, updateStudentProfile);



module.exports = router;



const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  getMyAccount,
  updateMyAccount,
} = require("../controllers/userController");


const router = express.Router();

// Get the authenticated user's account.
router.get("/me", protect, getMyAccount);

// Update the authenticated user's account.
router.put("/me", protect, updateMyAccount);


module.exports = router;

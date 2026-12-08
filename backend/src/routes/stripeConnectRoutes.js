
const express = require("express");


const { protect } = require("../middleware/authMiddleware");


const {
  startOnboarding,
  refreshOnboarding,
  getAccountStatus,
} = require("../controllers/stripeConnectController");


const router = express.Router();

// Prevent payment account responses from being cached.
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Start Stripe onboarding for an authenticated tutor.
router.post("/onboarding", protect, startOnboarding);

// Generate a new onboarding link for an authenticated tutor.
router.post(
  "/onboarding/refresh",
  protect,
  refreshOnboarding
);

// Get the authenticated tutor's payment account status.
router.get("/status", protect, getAccountStatus);


module.exports = router;
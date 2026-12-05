"use strict";

const express = require("express");

const {
  protect,
} = require("../middleware/authMiddleware");

const {
  listMyVerifications,
  getMyVerification,
  startMyIdentityVerification,
} = require("../controllers/tutorVerificationController");

const router = express.Router();

// Require authentication for every verification endpoint.
router.use(protect);

// Restrict all verification operations to tutors.
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");

  if (req.user?.role !== "tutor") {
    return res.status(403).json({
      success: false,
      message: "Tutor access required.",
    });
  }

  return next();
});

// Retrieve the authenticated tutor's verification history.
router.get("/", listMyVerifications);

// Start a Didit identity verification.
router.post("/identity/start", startMyIdentityVerification);

// Retrieve an individual verification owned by the tutor.
const background = require("../controllers/backgroundVerificationController");
router.post("/background/manual/start", background.startManual);
router.post("/background/certn/start", background.startCertn);

router.get("/:id", getMyVerification);

module.exports = router;

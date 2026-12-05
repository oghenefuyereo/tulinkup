"use strict";

const express = require("express");
const pool = require("../config/db");
const { protect } = require("../middleware/authMiddleware");
const { listNotifications, markNotificationRead, validNotificationId } = require("../services/inAppNotificationService");

const router = express.Router();
router.use(protect);
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

function unavailable(res) {
  console.error("In-app notification request unavailable.");
  return res.status(503).json({ success: false, message: "Notifications temporarily unavailable." });
}

router.get("/", async (req, res) => {
  try {
    const result = await listNotifications(pool, req.user.userId);
    return res.json({ success: true, ...result });
  } catch {
    return unavailable(res);
  }
});

router.post("/:id/read", async (req, res) => {
  if (!validNotificationId(req.params.id)) return res.status(400).json({ success: false });
  try {
    const found = await markNotificationRead(pool, req.user.userId, req.params.id);
    return found ? res.json({ success: true }) : res.status(404).json({ success: false });
  } catch {
    return unavailable(res);
  }
});

module.exports = router;

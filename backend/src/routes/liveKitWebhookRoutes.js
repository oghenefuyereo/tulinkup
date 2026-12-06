"use strict";

const express = require("express");
const { WebhookReceiver } = require("livekit-server-sdk");
const pool = require("../config/db");
const {
  attendanceEnabled,
  recordVerifiedAttendance,
} = require("../services/sessionAttendanceService");

function requireWebhookContentType(req, res, next) {
  res.set("Cache-Control", "no-store");

  if (!attendanceEnabled()) return res.sendStatus(404);
  if (!req.is("application/webhook+json")) return res.sendStatus(415);

  next();
}

function createLiveKitWebhookRouter(
  database = pool,
  receiver = new WebhookReceiver(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET
  )
) {
  const router = express.Router();

  async function handleLiveKitWebhook(req, res) {
    if (!Buffer.isBuffer(req.body)) return res.sendStatus(400);

    let event;
    try {
      event = await receiver.receive(
        req.body.toString("utf8"),
        req.get("Authorization")
      );
    } catch {
      return res.sendStatus(401);
    }

    try {
      await recordVerifiedAttendance(database, event);
      return res.sendStatus(204);
    } catch {
      console.error("Unable to record LiveKit attendance.");
      return res.sendStatus(503);
    }
  }

  // LiveKit verifies the signature against the original body.
  router.post(
    "/",
    requireWebhookContentType,
    express.raw({
      type: "application/webhook+json",
      limit: "256kb",
      inflate: false,
    }),
    handleLiveKitWebhook
  );

  // Keep parser errors and webhook bodies out of the global error logger.
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    return res.sendStatus([413, 415].includes(error.status) ? error.status : 400);
  });

  return router;
}

module.exports = { createLiveKitWebhookRouter };

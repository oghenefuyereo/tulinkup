"use strict";

const express = require("express");
const { WebhookReceiver } = require("livekit-server-sdk");
const pool = require("../config/db");

const {
  campusAttendanceEnabled,
  recordVerifiedCampusAttendance
} = require("../services/campusVolunteerAttendanceService");


const {
  campusRoomNamespace,
  createCampusClassroomLifecycle
} = require("../services/campusClassroomLifecycle");

const {
  attendanceEnabled,
  recordVerifiedAttendance,
} = require("../services/sessionAttendanceService");

function requireWebhookContentType(presenceService, meetingRooms, demos) {
  return function(req, res, next) {
  res.set("Cache-Control", "no-store");

  if (!attendanceEnabled() && !presenceService && !campusRoomNamespace() && !meetingRooms && !demos) {
    return res.sendStatus(404);
  }
  if (!req.is("application/webhook+json")) return res.sendStatus(415);

  next();
  };
}

function createLiveKitWebhookRouter(
  database = pool,
  receiver = new WebhookReceiver(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET
  ),
  presenceService = null,
  meetingRooms = null, demos = null, recruitment = null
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

    if (event.room?.name?.startsWith?.("hiring-interview-")) {
      try { if(recruitment) await recruitment.guardVerifiedEvent(event); return res.sendStatus(204); }
      catch { return res.sendStatus(503); }
    }
    if (typeof event.room?.name==="string" && event.room.name.startsWith("institution-demo-")) {
      try { if(demos) await demos.guardVerifiedEvent(event); return res.sendStatus(204); }
      catch { return res.sendStatus(503); }
    }

    if (
      typeof event.room?.name === "string" &&
      event.room.name.startsWith("tulinkup-meeting-")
    ) {
      try {
        if (meetingRooms) await meetingRooms.guardVerifiedEvent(event);
        return res.sendStatus(204);
      } catch {
        console.error("Unable to reconcile Meetings video access.");
        return res.sendStatus(503);
      }
    }

    if (
      typeof event.room?.name === "string" &&
      event.room.name.startsWith("campus-volunteer-")
    ) {
      try {
        const authorizedJoin =
          await createCampusClassroomLifecycle({
            database
          }).guardVerifiedEvent(event);

        if (campusAttendanceEnabled()) {
          await recordVerifiedCampusAttendance(
            database,
            event,
            { authorizedJoin: authorizedJoin === true }
          );
        }

        return res.sendStatus(204);
      } catch {
        console.error("Unable to reconcile Campus classroom.");
        return res.sendStatus(503);
      }
    }

    try {
      if (attendanceEnabled()) {
        await recordVerifiedAttendance(database, event);
      }
    } catch {
      console.error("Unable to record LiveKit attendance.");
      return res.sendStatus(503);
    }

    try {
      if (presenceService) {
        await presenceService.handleVerifiedEvent(event);
      }
    } catch {
      console.error("Unable to reconcile LiveKit presence.");
      return res.sendStatus(503);
    }

    return res.sendStatus(204);
  }

  // LiveKit verifies the signature against the original body.
  router.post(
    "/",
    requireWebhookContentType(presenceService, meetingRooms, demos),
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

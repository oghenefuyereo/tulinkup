"use strict";

const express = require("express");

const {
  handleDiditWebhook,
} = require("../controllers/diditWebhookController");

const router = express.Router();

// Prevent caching of webhook responses.
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Reject unsupported content types before parsing.
function requireJson(req, res, next) {
  if (!req.is("application/json")) {
    return res.status(415).json({
      message: "Unsupported content type.",
    });
  }

  next();
}

// Apply a dedicated parser before the global JSON middleware.
router.post(
  "/webhook",
  requireJson,
  express.json({
    type: "application/json",
    limit: "2mb",
    strict: true,
    inflate: false,
  }),
  handleDiditWebhook
);

// Keep parsing errors and sensitive request bodies
// away from the application's global error logger.
router.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error.type === "entity.too.large") {
    return res.status(413).json({
      message: "Webhook request is too large.",
    });
  }

  if (
    error.type === "encoding.unsupported" ||
    error.type === "charset.unsupported"
  ) {
    return res.status(415).json({
      message: "Unsupported webhook encoding.",
    });
  }

  if (
    error.type === "entity.parse.failed" ||
    error.type === "request.aborted" ||
    error.type === "request.size.invalid" ||
    error.status === 400
  ) {
    return res.status(400).json({
      message: "Invalid webhook request.",
    });
  }

  return res.status(503).json({
    message: "Webhook processing unavailable.",
  });
});

module.exports = router;

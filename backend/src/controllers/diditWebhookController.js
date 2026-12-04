"use strict";

const {
  requireDiditEnabled,
} = require("../config/didit");

const {
  verifyDiditWebhookSignature,
} = require("../utils/diditWebhookSignature");

const {
  parseDiditWebhookEvent,
} = require("../utils/diditWebhookEvent");

const {
  enqueueDiditEvent,
} = require("../services/diditWebhookQueueService");

// Authenticate and persist Didit webhook notifications.
async function handleDiditWebhook(req, res) {
  res.set("Cache-Control", "no-store");

  let event;

  try {
    const config = requireDiditEnabled();

    if (!config.applicationId) {
      return res.status(503).json({
        message: "Webhook configuration unavailable.",
      });
    }

    if (!req.is("application/json")) {
      return res.status(415).json({
        message: "Unsupported content type.",
      });
    }

    const signature = req.get("X-Signature-V2");

    verifyDiditWebhookSignature({
      payload: req.body,
      signature,
      secret: config.webhookSecret,
    });

    event = parseDiditWebhookEvent(req.body, {
      applicationId: config.applicationId,
      workflowId: config.workflowId,
    });
  } catch (error) {
    const status = [400, 401, 403, 503].includes(
      error.statusCode
    )
      ? error.statusCode
      : 503;

    return res.status(status).json({
      message: "Webhook could not be accepted.",
    });
  }

  try {
    await enqueueDiditEvent(event);

    // Acknowledge only after the event is durably queued.
    return res.status(200).json({
      received: true,
    });
  } catch {
    // Do not expose provider payloads, identity data,
    // database errors or internal verification details.
    return res.status(503).json({
      message: "Webhook processing temporarily unavailable.",
    });
  }
}

module.exports = {
  handleDiditWebhook,
};

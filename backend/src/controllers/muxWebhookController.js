"use strict";

const {
  parseVerifiedMuxWebhook,
  MuxWebhookSignatureError,
  MuxWebhookPayloadError
} = require("../services/muxWebhookSignature");

function createMuxWebhookController({
  processor,
  getSecret = () => process.env.MUX_WEBHOOK_SECRET
}) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");

    const secret = getSecret();

    if (typeof secret !== "string" || !secret.trim()) {
      return res.status(503).json({
        success: false,
        message: "Webhook unavailable."
      });
    }

    try {
      const event = parseVerifiedMuxWebhook(
        req.body,
        req.get("mux-signature"),
        { secret }
      );

      await processor.processEvent(event);

      return res.status(200).json({
        success: true
      });

    } catch (error) {
      if (error instanceof MuxWebhookSignatureError) {
        return res.status(401).json({
          success: false,
          message: "Invalid webhook signature."
        });
      }

      if (error instanceof MuxWebhookPayloadError) {
        return res.status(400).json({
          success: false,
          message: "Invalid webhook payload."
        });
      }

      console.warn(
        "Mux webhook processing requires retry."
      );

      return res.status(503).json({
        success: false,
        message: "Webhook processing unavailable."
      });
    }
  };
}

module.exports = {
  createMuxWebhookController
};

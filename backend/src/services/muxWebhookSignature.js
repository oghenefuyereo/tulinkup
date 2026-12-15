"use strict";

const crypto = require("node:crypto");
const { TextDecoder } = require("node:util");

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const TOLERANCE_SECONDS = 300;

class MuxWebhookSignatureError extends Error {
  constructor() {
    super("Invalid webhook signature.");
    this.name = "MuxWebhookSignatureError";
  }
}

class MuxWebhookPayloadError extends Error {
  constructor() {
    super("Invalid webhook payload.");
    this.name = "MuxWebhookPayloadError";
  }
}

function verifyMuxWebhookSignature(
  rawBody,
  signatureHeader,
  {
    secret,
    now = Date.now
  } = {}
) {
  if (
    typeof secret !== "string" ||
    !secret.trim()
  ) {
    throw new Error("Mux webhook signing secret is missing.");
  }

  if (
    !Buffer.isBuffer(rawBody) ||
    rawBody.length === 0 ||
    rawBody.length > MAX_WEBHOOK_BYTES ||
    typeof signatureHeader !== "string" ||
    signatureHeader.length > 4096
  ) {
    return false;
  }

  let timestamp = null;

  const signatures = [];

  for (const part of signatureHeader.split(",")) {
    const match = part.trim().match(
      /^([a-z][a-z0-9]*)=(.+)$/
    );

    if (!match) {
      return false;
    }

    const [, name, value] = match;

    if (name === "t") {
      if (
        timestamp !== null ||
        !/^[0-9]{1,12}$/.test(value)
      ) {
        return false;
      }

      timestamp = value;

    } else if (name === "v1") {
      if (!/^[a-fA-F0-9]{64}$/.test(value)) {
        return false;
      }

      signatures.push(
        Buffer.from(value, "hex")
      );

    } else if (!/^v[0-9]+$/.test(name)) {
      return false;
    }
  }

  if (
    timestamp === null ||
    signatures.length === 0
  ) {
    return false;
  }

  const receivedAt = Number(timestamp);

  const currentTime = Math.floor(
    now() / 1000
  );

  if (
    !Number.isSafeInteger(receivedAt) ||
    !Number.isSafeInteger(currentTime) ||
    Math.abs(currentTime - receivedAt) >
      TOLERANCE_SECONDS
  ) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret.trim())
    .update(`${timestamp}.`, "utf8")
    .update(rawBody)
    .digest();

  return signatures.some(signature =>
    crypto.timingSafeEqual(
      signature,
      expected
    )
  );
}

function parseVerifiedMuxWebhook(
  rawBody,
  signatureHeader,
  options
) {
  if (
    !verifyMuxWebhookSignature(
      rawBody,
      signatureHeader,
      options
    )
  ) {
    throw new MuxWebhookSignatureError();
  }

  let event;

  try {
    const json = new TextDecoder(
      "utf-8",
      { fatal: true }
    ).decode(rawBody);

    event = JSON.parse(json);

  } catch {
    throw new MuxWebhookPayloadError();
  }

  if (
    !event ||
    typeof event !== "object" ||
    Array.isArray(event) ||
    typeof event.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(event.id) ||
    typeof event.type !== "string" ||
    !/^[A-Za-z0-9_.-]{1,255}$/.test(event.type) ||
    !event.data ||
    typeof event.data !== "object" ||
    Array.isArray(event.data)
  ) {
    throw new MuxWebhookPayloadError();
  }

  return event;
}

module.exports = {
  verifyMuxWebhookSignature,
  parseVerifiedMuxWebhook,
  MuxWebhookSignatureError,
  MuxWebhookPayloadError,
  MAX_WEBHOOK_BYTES,
  TOLERANCE_SECONDS
};

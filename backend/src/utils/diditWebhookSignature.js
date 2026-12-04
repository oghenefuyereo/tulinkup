"use strict";

const {
  createHmac,
  timingSafeEqual,
} = require("node:crypto");

const {
  verificationError,
} = require("./tutorVerification");

const MAX_WEBHOOK_AGE_SECONDS = 300;
const MAX_CANONICAL_DEPTH = 64;

// Canonicalize JSON recursively using sorted object keys.
// Preserve array order and normalize integer-valued numbers.
function canonicalizeDiditPayload(value, depth = 0) {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw verificationError("Invalid webhook payload.");
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      (Number.isInteger(value) &&
        !Number.isSafeInteger(value))
    ) {
      throw verificationError("Invalid webhook number.");
    }

    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return "[" + value.map((item) =>
      canonicalizeDiditPayload(item, depth + 1)
    ).join(",") + "]";
  }

  if (
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" +
      canonicalizeDiditPayload(value[key], depth + 1)
    ).join(",") + "}";
  }

  throw verificationError("Invalid webhook payload.");
}

// Authenticate the complete payload using HMAC-SHA256.
// Never trust an unsigned timestamp header.
function verifyDiditWebhookSignature({
  payload,
  signature,
  secret,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  if (
    typeof secret !== "string" ||
    !secret.trim()
  ) {
    throw verificationError(
      "Webhook configuration unavailable.",
      503
    );
  }

  if (
    typeof signature !== "string" ||
    !/^[a-fA-F0-9]{64}$/.test(signature)
  ) {
    throw verificationError(
      "Invalid webhook signature.",
      401
    );
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload)
  ) {
    throw verificationError("Invalid webhook payload.");
  }

  const canonical = canonicalizeDiditPayload(payload);

  const expected = createHmac("sha256", secret)
    .update(canonical, "utf8")
    .digest();

  const received = Buffer.from(signature, "hex");

  if (!timingSafeEqual(expected, received)) {
    throw verificationError(
      "Webhook authentication failed.",
      401
    );
  }

  // Validate the authenticated timestamp only.
  if (
    !Number.isSafeInteger(payload.timestamp) ||
    payload.timestamp <= 0 ||
    !Number.isSafeInteger(nowSeconds) ||
    Math.abs(nowSeconds - payload.timestamp) >
      MAX_WEBHOOK_AGE_SECONDS
  ) {
    throw verificationError(
      "Webhook timestamp is invalid or expired.",
      401
    );
  }

  return true;
}

module.exports = {
  MAX_WEBHOOK_AGE_SECONDS,
  canonicalizeDiditPayload,
  verifyDiditWebhookSignature,
};

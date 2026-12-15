"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  verifyMuxWebhookSignature,
  parseVerifiedMuxWebhook,
  MuxWebhookSignatureError,
  MuxWebhookPayloadError,
  MAX_WEBHOOK_BYTES
} = require("../src/services/muxWebhookSignature");

const secret = "simulated-webhook-secret";
const currentTime = 1800000000;

const options = {
  secret,
  now: () => currentTime * 1000
};

const event = {
  id: "event-test",
  type: "video.asset.ready",
  data: {
    id: "asset-test"
  }
};

const body = Buffer.from(
  JSON.stringify(event, null, 2)
);

function sign(
  rawBody,
  timestamp = currentTime,
  key = secret
) {
  const signature = crypto
    .createHmac("sha256", key)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest("hex");

  return `t=${timestamp},v1=${signature}`;
}

test("Valid webhook signature is accepted", () => {
  assert.equal(
    verifyMuxWebhookSignature(
      body,
      sign(body),
      options
    ),
    true
  );
});

test("Modified webhook payload is rejected", () => {
  const modified = Buffer.from(
    JSON.stringify(event)
  );

  assert.equal(
    verifyMuxWebhookSignature(
      modified,
      sign(body),
      options
    ),
    false
  );
});

test("Incorrect secrets are rejected", () => {
  assert.equal(
    verifyMuxWebhookSignature(
      body,
      sign(body, currentTime, "wrong-secret"),
      options
    ),
    false
  );
});

test("Expired signatures are rejected", () => {
  assert.equal(
    verifyMuxWebhookSignature(
      body,
      sign(body, currentTime - 301),
      options
    ),
    false
  );
});

test("Future-dated signatures are rejected", () => {
  assert.equal(
    verifyMuxWebhookSignature(
      body,
      sign(body, currentTime + 301),
      options
    ),
    false
  );
});

test("Missing and malformed headers are rejected", () => {
  for (const header of [
    undefined,
    "",
    "invalid",
    "t=1800000000",
    "t=invalid,v1=abc"
  ]) {
    assert.equal(
      verifyMuxWebhookSignature(
        body,
        header,
        options
      ),
      false
    );
  }
});

test("Duplicate timestamps are rejected", () => {
  const header =
    `${sign(body)},t=${currentTime}`;

  assert.equal(
    verifyMuxWebhookSignature(
      body,
      header,
      options
    ),
    false
  );
});

test("Multiple signature candidates are supported", () => {
  const header =
    `${sign(body)},v1=${"0".repeat(64)}`;

  assert.equal(
    verifyMuxWebhookSignature(
      body,
      header,
      options
    ),
    true
  );
});

test("Invalid signatures prevent event parsing", () => {
  assert.throws(
    () => parseVerifiedMuxWebhook(
      body,
      sign(body, currentTime, "wrong-secret"),
      options
    ),
    MuxWebhookSignatureError
  );
});

test("Valid signed events are parsed", () => {
  assert.deepEqual(
    parseVerifiedMuxWebhook(
      body,
      sign(body),
      options
    ),
    event
  );
});

test("Malformed signed JSON is rejected", () => {
  const invalid = Buffer.from("{invalid");

  assert.throws(
    () => parseVerifiedMuxWebhook(
      invalid,
      sign(invalid),
      options
    ),
    MuxWebhookPayloadError
  );
});

test("Invalid event structure is rejected", () => {
  const invalid = Buffer.from(
    JSON.stringify({ id: "event-test" })
  );

  assert.throws(
    () => parseVerifiedMuxWebhook(
      invalid,
      sign(invalid),
      options
    ),
    MuxWebhookPayloadError
  );
});

test("Non-raw and oversized bodies are rejected", () => {
  assert.equal(
    verifyMuxWebhookSignature(
      event,
      sign(body),
      options
    ),
    false
  );

  const oversized = Buffer.alloc(
    MAX_WEBHOOK_BYTES + 1
  );

  assert.equal(
    verifyMuxWebhookSignature(
      oversized,
      sign(oversized),
      options
    ),
    false
  );
});

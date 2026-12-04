"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");

const {
  canonicalizeDiditPayload,
  verifyDiditWebhookSignature,
} = require("../src/utils/diditWebhookSignature");

const secret = "synthetic-webhook-secret";
const nowSeconds = 1796342400;

const payload = {
  timestamp: nowSeconds,
  status: "Approved",
  metadata: {
    attempt_id: "22222222-2222-4222-8222-222222222222",
  },
};

// Generate signatures using independent expected JSON.
function signCanonical(canonical, key = secret) {
  return createHmac("sha256", key)
    .update(canonical, "utf8")
    .digest("hex");
}

const canonical =
  '{"metadata":{"attempt_id":"22222222-2222-4222-8222-222222222222"},' +
  '"status":"Approved","timestamp":1796342400}';

const signature = signCanonical(canonical);

function verify(overrides = {}) {
  return verifyDiditWebhookSignature({
    payload,
    signature,
    secret,
    nowSeconds,
    ...overrides,
  });
}

test("Accepts a correctly signed webhook", () => {
  assert.equal(verify(), true);
});

test("Accepts uppercase hexadecimal signatures", () => {
  assert.equal(
    verify({ signature: signature.toUpperCase() }),
    true
  );
});

test("Sorts object keys", () => {
  assert.equal(
    canonicalizeDiditPayload({ z: 1, a: 2 }),
    '{"a":2,"z":1}'
  );
});

test("Sorts nested object keys", () => {
  assert.equal(
    canonicalizeDiditPayload({
      z: { b: 2, a: 1 },
      a: true,
    }),
    '{"a":true,"z":{"a":1,"b":2}}'
  );
});

test("Preserves array order", () => {
  assert.equal(
    canonicalizeDiditPayload([3, 1, 2]),
    "[3,1,2]"
  );
});

test("Canonicalizes objects inside arrays", () => {
  assert.equal(
    canonicalizeDiditPayload([{ z: 1, a: 2 }]),
    '[{"a":2,"z":1}]'
  );
});

test("Preserves Unicode characters", () => {
  assert.equal(
    canonicalizeDiditPayload({ name: "Élodie" }),
    '{"name":"Élodie"}'
  );
});

test("Normalizes integer-valued numbers", () => {
  assert.equal(
    canonicalizeDiditPayload({ value: 10.0 }),
    '{"value":10}'
  );
});

test("Preserves null and boolean values", () => {
  assert.equal(
    canonicalizeDiditPayload([null, true, false]),
    "[null,true,false]"
  );
});

test("Accepts reordered signed payload keys", () => {
  assert.equal(
    verify({
      payload: {
        metadata: payload.metadata,
        status: payload.status,
        timestamp: payload.timestamp,
      },
    }),
    true
  );
});

test("Rejects a modified verification status", () => {
  assert.throws(
    () => verify({
      payload: { ...payload, status: "Declined" },
    }),
    { statusCode: 401 }
  );
});

test("Rejects a modified reservation identifier", () => {
  assert.throws(
    () => verify({
      payload: {
        ...payload,
        metadata: { attempt_id: "different-attempt" },
      },
    }),
    { statusCode: 401 }
  );
});

test("Rejects a modified signed timestamp", () => {
  assert.throws(
    () => verify({
      payload: { ...payload, timestamp: nowSeconds + 1 },
    }),
    { statusCode: 401 }
  );
});

test("Rejects an incorrect webhook secret", () => {
  assert.throws(
    () => verify({ secret: "incorrect-secret" }),
    { statusCode: 401 }
  );
});

for (const invalid of [
  undefined,
  null,
  "",
  "abc",
  "g".repeat(64),
  "a".repeat(63),
  "a".repeat(65),
  "0".repeat(64),
]) {
  test(`Rejects invalid signature: ${String(invalid)}`, () => {
    assert.throws(
      () => verify({ signature: invalid }),
      { statusCode: 401 }
    );
  });
}

test("Rejects a missing webhook secret", () => {
  assert.throws(
    () => verify({ secret: "" }),
    { statusCode: 503 }
  );
});

test("Rejects an expired authenticated webhook", () => {
  assert.throws(
    () => verify({ nowSeconds: nowSeconds + 301 }),
    { statusCode: 401 }
  );
});

test("Rejects an excessively future-dated webhook", () => {
  assert.throws(
    () => verify({ nowSeconds: nowSeconds - 301 }),
    { statusCode: 401 }
  );
});

test("Accepts the 300-second past boundary", () => {
  assert.equal(
    verify({ nowSeconds: nowSeconds + 300 }),
    true
  );
});

test("Accepts the 300-second future boundary", () => {
  assert.equal(
    verify({ nowSeconds: nowSeconds - 300 }),
    true
  );
});

for (const invalid of [
  null,
  "1796342400",
  1796342400.5,
  0,
]) {
  test(`Rejects signed invalid timestamp: ${String(invalid)}`, () => {
    const body = { timestamp: invalid };

    assert.throws(
      () => verify({
        payload: body,
        signature: signCanonical(JSON.stringify(body)),
      }),
      { statusCode: 401 }
    );
  });
}

test("Rejects a missing signed timestamp", () => {
  assert.throws(
    () => verify({
      payload: {},
      signature: signCanonical("{}"),
    }),
    { statusCode: 401 }
  );
});

test("Rejects a null payload", () => {
  assert.throws(
    () => verify({ payload: null }),
    { statusCode: 400 }
  );
});

test("Rejects an array as the webhook payload", () => {
  assert.throws(
    () => verify({ payload: [] }),
    { statusCode: 400 }
  );
});

test("Rejects excessive nesting", () => {
  let nested = {};

  for (let i = 0; i < 70; i++) {
    nested = { child: nested };
  }

  assert.throws(
    () => canonicalizeDiditPayload(nested),
    { statusCode: 400 }
  );
});

for (const invalid of [
  NaN,
  Infinity,
  -Infinity,
  Number.MAX_SAFE_INTEGER + 1,
]) {
  test(`Rejects unsafe number: ${String(invalid)}`, () => {
    assert.throws(
      () => canonicalizeDiditPayload(invalid),
      { statusCode: 400 }
    );
  });
}

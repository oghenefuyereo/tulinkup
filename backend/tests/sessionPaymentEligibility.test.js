"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  hasValidPrivatePayment,
  hasValidGroupPricing,
  hasValidGroupPayment,
} = require("../src/utils/sessionPaymentEligibility");

const freeBooking = {
  hourly_rate_cents: 0,
  total_price_cents: 0,
  platform_commission_cents: 0,
  tutor_earnings_cents: 0,
  duration_minutes: 60,
  currency: "CAD",
  payment_status: "not_required",
};

const paidBooking = {
  ...freeBooking,
  hourly_rate_cents: 2500,
  total_price_cents: 2500,
  platform_commission_cents: 500,
  tutor_earnings_cents: 2000,
  payment_status: "paid",
};

const freeClass = {
  price_cents: 0,
  currency: "CAD",
  minimum_students: 1,
  maximum_students: 20,
};

const freeEnrollment = {
  enrollment_status: "confirmed",
  currency: "CAD",
  price_cents: 0,
  amount_paid_cents: 0,
  payment_status: "not_required",
};

test("accepts valid free private tutoring", () => {
  assert.equal(
    hasValidPrivatePayment(freeBooking),
    true
  );
});

test("accepts valid paid private tutoring", () => {
  assert.equal(
    hasValidPrivatePayment(paidBooking),
    true
  );
});

test("rejects unpaid private tutoring", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...paidBooking,
      payment_status: "unpaid",
    }),
    false
  );
});

test("rejects missing payment status", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...freeBooking,
      payment_status: null,
    }),
    false
  );
});

test("rejects incorrect private session price", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...paidBooking,
      total_price_cents: 1000,
    }),
    false
  );
});

test("rejects incorrect revenue allocation", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...paidBooking,
      tutor_earnings_cents: 1000,
    }),
    false
  );
});

test("rejects unsupported currency", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...freeBooking,
      currency: "USD",
    }),
    false
  );
});

test("rejects invalid private duration", () => {
  assert.equal(
    hasValidPrivatePayment({
      ...freeBooking,
      duration_minutes: 10,
    }),
    false
  );
});

test("accepts valid free group pricing", () => {
  assert.equal(
    hasValidGroupPricing(freeClass),
    true
  );
});

test("rejects excessive group capacity", () => {
  assert.equal(
    hasValidGroupPricing({
      ...freeClass,
      maximum_students: 21,
    }),
    false
  );
});

test("rejects excessive group revenue", () => {
  assert.equal(
    hasValidGroupPricing({
      ...freeClass,
      price_cents: 1000,
      maximum_students: 20,
    }),
    false
  );
});

test("accepts confirmed free enrollment", () => {
  assert.equal(
    hasValidGroupPayment(
      freeEnrollment,
      freeClass
    ),
    true
  );
});

test("rejects cancelled enrollment", () => {
  assert.equal(
    hasValidGroupPayment({
      ...freeEnrollment,
      enrollment_status: "cancelled",
    }, freeClass),
    false
  );
});

test("accepts verified paid enrollment", () => {
  assert.equal(
    hasValidGroupPayment({
      ...freeEnrollment,
      price_cents: 500,
      amount_paid_cents: 500,
      payment_status: "paid",
    }, {
      ...freeClass,
      price_cents: 500,
    }),
    true
  );
});

test("rejects insufficient group payment", () => {
  assert.equal(
    hasValidGroupPayment({
      ...freeEnrollment,
      price_cents: 500,
      amount_paid_cents: 100,
      payment_status: "paid",
    }, {
      ...freeClass,
      price_cents: 500,
    }),
    false
  );
});

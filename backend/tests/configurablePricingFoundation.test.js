"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PRICING,
  calculateRevenueSplit,
  calculateGroupRevenue,
} = require("../src/utils/pricing");

function withCommission(percent) {
  return {
    ...PRICING,
    PLATFORM_COMMISSION_PERCENT: percent,
    TUTOR_REVENUE_PERCENT: 100 - percent,
  };
}

test("existing 20/80 pricing and all availability flags remain unchanged", () => {
  assert.equal(PRICING.PLATFORM_COMMISSION_PERCENT, 20);
  assert.equal(PRICING.TUTOR_REVENUE_PERCENT, 80);
  assert.equal(PRICING.MAX_PRIVATE_HOURLY_RATE_CENTS, 2500);
  assert.equal(PRICING.MAX_GROUP_PRICE_CENTS, 1000);
  assert.equal(PRICING.MAX_GROUP_REVENUE_CENTS, 10000);
  assert.equal(PRICING.MAX_GROUP_STUDENTS, 20);
  assert.equal(PRICING.FREE_TUTORING_ENABLED, true);
  assert.equal(PRICING.PAID_TUTORING_ENABLED, false);
  assert.equal(PRICING.TUTOR_TRANSFERS_ENABLED, false);
  for (let amount = 0; amount <= 10000; amount++) {
    const expected = Math.floor(amount / 5) + Math.round((amount % 5) / 5);
    assert.equal(calculateRevenueSplit(amount).platformCommissionCents, expected);
  }
});

test("15% and 35% commission leave the exact remainder to the tutor", () => {
  assert.deepEqual(calculateRevenueSplit(2500, withCommission(15)), {
    grossAmountCents: 2500,
    platformCommissionCents: 375,
    tutorEarningsCents: 2125,
    currency: "CAD",
  });
  assert.equal(calculateRevenueSplit(2500, withCommission(35)).platformCommissionCents, 875);
});

test("percentage extremes and free tutoring remain exact", () => {
  for (let rate = 0; rate <= 100; rate++) {
    assert.equal(calculateRevenueSplit(0, withCommission(rate)).platformCommissionCents, 0);
    const result = calculateRevenueSplit(1234, withCommission(rate));
    assert.equal(result.platformCommissionCents + result.tutorEarningsCents, 1234);
  }
  assert.equal(calculateRevenueSplit(1234, withCommission(0)).tutorEarningsCents, 1234);
  assert.equal(calculateRevenueSplit(1234, withCommission(100)).tutorEarningsCents, 0);
});

test("half-cent ties round up and group earnings round per student", () => {
  assert.equal(calculateRevenueSplit(10, withCommission(15)).platformCommissionCents, 2);
  const result = calculateGroupRevenue(105, 3, withCommission(10));
  assert.equal(result.platformCommissionCents, 33);
  assert.equal(result.tutorEarningsCents, 282);
});

test("the largest safe integer is calculated without floating-point loss", () => {
  const amount = Number.MAX_SAFE_INTEGER;
  const result = calculateRevenueSplit(amount, withCommission(37));
  assert.equal(result.platformCommissionCents, Number((BigInt(amount) * 37n + 50n) / 100n));
  assert.equal(result.platformCommissionCents + result.tutorEarningsCents, amount);
});

test("invalid percentages, inconsistent shares, and unsafe amounts are rejected", () => {
  for (const rate of [-1, 101, 15.5, NaN, Infinity, "20", null]) {
    assert.throws(() => calculateRevenueSplit(100, { ...PRICING, PLATFORM_COMMISSION_PERCENT: rate }));
  }
  assert.throws(() => calculateRevenueSplit(100, { ...PRICING, TUTOR_REVENUE_PERCENT: 79 }));
  for (const amount of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, "50"]) {
    assert.throws(() => calculateRevenueSplit(amount, withCommission(20)));
  }
});

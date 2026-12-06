"use strict";

const {
  PRICING: ORIGINAL_PRICING,
  calculatePrivateSessionPrice,
  validateGroupPricing,
} = require("./pricing");

// Check whether a stored monetary amount is valid.
function validAmount(value) {
  return (
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

// Verify the pricing and payment of a private booking.
function hasValidPrivatePayment(booking) {
  const {
    hourly_rate_cents,
    total_price_cents,
    platform_commission_cents,
    tutor_earnings_cents,
    duration_minutes,
    currency,
    payment_status,
  } = booking;

  // Reject bookings without valid stored pricing.
  if (
    !validAmount(hourly_rate_cents) ||
    !validAmount(total_price_cents) ||
    !validAmount(platform_commission_cents) ||
    !validAmount(tutor_earnings_cents) ||
    currency !== ORIGINAL_PRICING.CURRENCY
  ) {
    return false;
  }

  // Verify the original session price.
  try {
    const expectedPrice =
      calculatePrivateSessionPrice(
        hourly_rate_cents,
        duration_minutes,
        ORIGINAL_PRICING
      );

    if (expectedPrice !== total_price_cents) {
      return false;
    }
  } catch {
    return false;
  }

  // Verify the stored revenue breakdown.
  if (
    platform_commission_cents +
      tutor_earnings_cents !==
    total_price_cents
  ) {
    return false;
  }

  // Free sessions do not require payment.
  if (total_price_cents === 0) {
    return payment_status === "not_required";
  }

  // Paid sessions require a verified payment status.
  return payment_status === "paid";
}

// Verify the original group class pricing and capacity.
function hasValidGroupPricing(classroom) {
  if (
    !validAmount(classroom.price_cents) ||
    classroom.currency !== ORIGINAL_PRICING.CURRENCY
  ) {
    return false;
  }

  try {
    validateGroupPricing(
      classroom.price_cents,
      classroom.minimum_students,
      classroom.maximum_students,
      ORIGINAL_PRICING
    );

    return true;
  } catch {
    return false;
  }
}

// Verify a student's group class payment.
function hasValidGroupPayment(
  enrollment,
  classroom
) {
  if (
    !enrollment ||
    enrollment.enrollment_status !== "confirmed" ||
    enrollment.currency !== ORIGINAL_PRICING.CURRENCY ||
    !validAmount(enrollment.amount_paid_cents)
  ) {
    return false;
  }

  // Use the price stored when the student enrolled.
  let priceCents = enrollment.price_cents;

  // Preserve older confirmed free enrolments.
  if (
    priceCents === null &&
    classroom.price_cents === 0 &&
    enrollment.payment_status === "not_required" &&
    enrollment.amount_paid_cents === 0
  ) {
    priceCents = 0;
  }

  // Reject missing or invalid enrolment prices.
  if (
    !validAmount(priceCents) ||
    priceCents > ORIGINAL_PRICING.MAX_GROUP_PRICE_CENTS
  ) {
    return false;
  }

  // Free enrolments must not contain a payment.
  if (priceCents === 0) {
    return (
      enrollment.payment_status === "not_required" &&
      enrollment.amount_paid_cents === 0
    );
  }

  // Paid enrolments require payment of the stored price.
  return (
    enrollment.payment_status === "paid" &&
    enrollment.amount_paid_cents >= priceCents
  );
}

module.exports = {
  validAmount,
  hasValidPrivatePayment,
  hasValidGroupPricing,
  hasValidGroupPayment,
};

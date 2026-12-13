"use strict";

const {
  PRICING: ORIGINAL_PRICING,
  calculatePrivateSessionPrice,
  getAgreementPricing,
  calculateRevenueSplit,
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
        getAgreementPricing(booking.platform_commission_percent)
      );

    if (expectedPrice !== total_price_cents) {
      return false;
    }
  } catch {
    return false;
  }

  // New rows include the agreement percentage; retain legacy validation only
  // for callers that have not yet supplied the snapshot column.
  if (booking.platform_commission_percent !== undefined) {
    try {
      const revenue=calculateRevenueSplit(total_price_cents,getAgreementPricing(booking.platform_commission_percent));
      if (revenue.platformCommissionCents!==platform_commission_cents || revenue.tutorEarningsCents!==tutor_earnings_cents) return false;
    } catch { return false; }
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
      getAgreementPricing(classroom.platform_commission_percent)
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
  let agreed;
  try { agreed = getAgreementPricing(enrollment.platform_commission_percent); } catch { return false; }
  if (
    !validAmount(priceCents) ||
    priceCents > agreed.MAX_GROUP_PRICE_CENTS
  ) {
    return false;
  }

  if (enrollment.platform_commission_percent !== undefined && enrollment.price_cents !== null) {
    try {
      const revenue=calculateRevenueSplit(priceCents,agreed);
      if (revenue.platformCommissionCents!==enrollment.platform_commission_cents ||
          revenue.tutorEarningsCents!==enrollment.tutor_earnings_cents ||
          priceCents!==classroom.price_cents ||
          agreed.PLATFORM_COMMISSION_PERCENT!==getAgreementPricing(classroom.platform_commission_percent).PLATFORM_COMMISSION_PERCENT) return false;
    } catch { return false; }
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

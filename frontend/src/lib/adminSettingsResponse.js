// Check that numeric settings stay within the supported limits.
function integerBetween(value, minimum, maximum) {
  return Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum;
}

function validObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value);
}

function invalid() {
  throw new Error("Invalid platform settings response.");
}

// Validate the settings before exposing them to the dashboard.
export function validateAdminSettingsResponse(data) {
  if (
    !validObject(data) ||
    data.success !== true ||
    !validObject(data.settings)
  ) {
    invalid();
  }

  const settings = data.settings;

  const {
    currency,
    pricingVersion = null,
    pricingEditingEnabled = false,
    minPrivateHourlyRateCents,
    maxPrivateHourlyRateCents,
    maxPrivateStudents,
    minGroupPriceCents,
    maxGroupPriceCents,
    minGroupCapacity,
    maxGroupStudents,
    maxGroupRevenueCents,
    platformCommissionPercent,
    tutorRevenuePercent,
    freeTutoringEnabled,
    paidTutoringEnabled,
    tutorTransfersEnabled,
  } = settings;

  if (
    currency !== "CAD" ||
    (pricingVersion !== null && !integerBetween(pricingVersion, 1, 2147483647)) ||
    typeof pricingEditingEnabled !== "boolean" ||
    (pricingEditingEnabled && (pricingVersion === null || paidTutoringEnabled || tutorTransfersEnabled)) ||
    !integerBetween(minPrivateHourlyRateCents, 0, 10000) ||
    !integerBetween(
      maxPrivateHourlyRateCents,
      minPrivateHourlyRateCents,
      10000
    ) ||
    maxPrivateStudents !== 1 ||
    !integerBetween(minGroupPriceCents, 0, 5000) ||
    !integerBetween(
      maxGroupPriceCents,
      minGroupPriceCents,
      5000
    ) ||
    !integerBetween(minGroupCapacity, 2, 50) ||
    !integerBetween(
      maxGroupStudents,
      minGroupCapacity,
      50
    ) ||
    !integerBetween(maxGroupRevenueCents, 0, 100000) ||
    minGroupPriceCents * minGroupCapacity >
      maxGroupRevenueCents ||
    !integerBetween(platformCommissionPercent, 0, 50) ||
    !integerBetween(tutorRevenuePercent, 50, 100) ||
    platformCommissionPercent + tutorRevenuePercent !== 100 ||
    typeof freeTutoringEnabled !== "boolean" ||
    typeof paidTutoringEnabled !== "boolean" ||
    typeof tutorTransfersEnabled !== "boolean"
  ) {
    invalid();
  }

  // Return only the settings administrators need to see.
  return {
    success: true,
    settings: {
      currency,
      pricingVersion,
      pricingEditingEnabled,
      minPrivateHourlyRateCents,
      maxPrivateHourlyRateCents,
      maxPrivateStudents,
      minGroupPriceCents,
      maxGroupPriceCents,
      minGroupCapacity,
      maxGroupStudents,
      maxGroupRevenueCents,
      platformCommissionPercent,
      tutorRevenuePercent,
      freeTutoringEnabled,
      paidTutoringEnabled,
      tutorTransfersEnabled,
    },
  };
}

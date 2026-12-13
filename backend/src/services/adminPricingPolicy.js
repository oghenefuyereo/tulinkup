"use strict";

// Proposed absolute safety ceilings, distinct from the editable marketplace limits.
// Existing defaults and database constraints are not changed in this phase.
const LIMITS = Object.freeze({
  privateRateCents: 10000,
  groupPriceCents: 5000,
  groupStudents: 50,
  groupRevenueCents: 100000,
  commissionPercent: 50,
});

// The deployment operator must explicitly enable this only after migration 041
// and staging validation. Unset or any other value is disabled.
const EDITING_ENABLED = process.env.PLATFORM_PRICING_EDITING_ENABLED === "true";
const ACTION = "platform_pricing_update";
const TARGET = "1";
const FIELDS = Object.freeze({
  minPrivateHourlyRateCents: "min_private_hourly_rate_cents",
  maxPrivateHourlyRateCents: "max_private_hourly_rate_cents",
  minGroupPriceCents: "min_group_price_cents",
  maxGroupPriceCents: "max_group_price_cents",
  maxGroupStudents: "max_group_students",
  maxGroupRevenueCents: "max_group_revenue_cents",
  platformCommissionPercent: "platform_commission_percent",
});
const KEYS = Object.freeze(Object.keys(FIELDS));
function pricingError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw pricingError("Invalid " + label + ".");
  }
}

function validatePricingBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(body))) {
    throw pricingError("Invalid pricing update.");
  }
  const allowed = [...KEYS, "expectedVersion", "reason"];
  const keys = Reflect.ownKeys(body);
  if (keys.length !== allowed.length || keys.some(key => !allowed.includes(key))) {
    throw pricingError("Provide exactly the supported pricing fields, version and reason.");
  }
  const data = {};
  for (const key of allowed) {
    const descriptor = Object.getOwnPropertyDescriptor(body, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw pricingError("Invalid pricing field.");
    }
    data[key] = descriptor.value;
  }
  integer(data.expectedVersion, 1, 2147483646, "pricing version");
  if (data.reason !== "PLATFORM_CONFIGURATION") throw pricingError("Invalid administrative reason.");
  integer(data.minPrivateHourlyRateCents, 0, LIMITS.privateRateCents, "minimum private hourly rate");
  integer(data.maxPrivateHourlyRateCents, data.minPrivateHourlyRateCents, LIMITS.privateRateCents, "maximum private hourly rate");
  integer(data.minGroupPriceCents, 0, LIMITS.groupPriceCents, "minimum group price");
  integer(data.maxGroupPriceCents, data.minGroupPriceCents, LIMITS.groupPriceCents, "maximum group price");
  integer(data.maxGroupStudents, 2, LIMITS.groupStudents, "group capacity");
  integer(data.maxGroupRevenueCents, 0, LIMITS.groupRevenueCents, "group revenue");
  integer(data.platformCommissionPercent, 0, LIMITS.commissionPercent, "platform commission");
  return Object.freeze(data);
}

function checkCapacity(data, minimumCapacity) {
  integer(minimumCapacity, 2, LIMITS.groupStudents, "configured minimum group capacity");
  if (data.maxGroupStudents < minimumCapacity ||
      data.maxGroupPriceCents * minimumCapacity > data.maxGroupRevenueCents) {
    throw pricingError("The maximum group price must support the minimum class capacity.");
  }
}

// Canonical non-sensitive database values for comparing and recording an audit.
function snapshot(row) {
  const result = {};
  for (const key of KEYS) {
    const column = FIELDS[key];
    const value = key === "platformCommissionPercent" ? Number(row[column]) : row[column];
    if (row[column] === null || row[column] === undefined || !Number.isSafeInteger(value)) {
      throw pricingError("Stored pricing data is invalid.", 503);
    }
    result[column] = value;
  }
  if (row.tutor_revenue_percent === null || row.tutor_revenue_percent === undefined ||
      Number(row.tutor_revenue_percent) !== 100 - result.platform_commission_percent) {
    throw pricingError("Stored tutor share is invalid.", 503);
  }
  result.tutor_revenue_percent = Number(row.tutor_revenue_percent);
  return result;
}

module.exports = { LIMITS, EDITING_ENABLED, ACTION, TARGET, FIELDS, KEYS,
  pricingError, validatePricingBody, checkCapacity, snapshot };

// Absolute safety bounds, not the current marketplace prices.
export const LIMITS = Object.freeze({ privateRateCents: 10000, groupPriceCents: 5000, groupStudents: 50, groupRevenueCents: 100000, commissionPercent: 50 });
const within = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;

// Validate and whitelist public pricing returned by the authoritative backend.
export function normalizeMarketplacePricing(p) {
  if (!p || p.currency !== "CAD" || !within(p.pricingVersion, 1, Number.MAX_SAFE_INTEGER) ||
      !within(p.minPrivateHourlyRateCents, 0, LIMITS.privateRateCents) ||
      !within(p.maxPrivateHourlyRateCents, p.minPrivateHourlyRateCents, LIMITS.privateRateCents) ||
      !within(p.minGroupPriceCents, 0, LIMITS.groupPriceCents) ||
      !within(p.maxGroupPriceCents, p.minGroupPriceCents, LIMITS.groupPriceCents) ||
      !within(p.minGroupCapacity, 2, LIMITS.groupStudents) ||
      !within(p.maxGroupStudents, p.minGroupCapacity, LIMITS.groupStudents) ||
      !within(p.maxGroupRevenueCents, p.minGroupPriceCents * p.minGroupCapacity, LIMITS.groupRevenueCents) ||
      !within(p.platformCommissionPercent, 0, LIMITS.commissionPercent) ||
      p.tutorRevenuePercent !== 100 - p.platformCommissionPercent ||
      typeof p.freeTutoringEnabled !== "boolean" || typeof p.paidTutoringEnabled !== "boolean") return null;
  const keys = ["currency","pricingVersion","minPrivateHourlyRateCents","maxPrivateHourlyRateCents","minGroupPriceCents","maxGroupPriceCents","minGroupCapacity","maxGroupStudents","maxGroupRevenueCents","platformCommissionPercent","tutorRevenuePercent","freeTutoringEnabled","paidTutoringEnabled"];
  return Object.fromEntries(keys.map(key => [key, p[key]]));
}

export function validPrice(cents, rules, kind = "private") {
  if (!rules || !Number.isSafeInteger(cents) || cents < 0) return false;
  const [min,max] = kind === "group" ? [rules.minGroupPriceCents,rules.maxGroupPriceCents] : [rules.minPrivateHourlyRateCents,rules.maxPrivateHourlyRateCents];
  return cents === 0 || (cents >= min && cents <= max);
}

export function allowedGroupCapacity(cents, rules) {
  if (!validPrice(cents, rules, "group")) return 0;
  return cents === 0 ? rules.maxGroupStudents : Math.min(rules.maxGroupStudents, Math.floor(rules.maxGroupRevenueCents / cents));
}

export function commissionCents(gross, percent) {
  if (!within(gross, 0, Number.MAX_SAFE_INTEGER) || !within(percent, 0, LIMITS.commissionPercent)) return null;
  return Number((BigInt(gross) * BigInt(percent) + 50n) / 100n);
}

// Untagged historical rows predate configurable pricing and used 20%.
export function storedCommission(record) {
  const raw = record?.platformCommissionPercent ?? record?.platform_commission_percent;
  if (raw == null) return 20;
  const percent = typeof raw === "string" && /^\d+(?:\.0+)?$/.test(raw) ? Number(raw) : raw;
  return within(percent, 0, LIMITS.commissionPercent) ? percent : null;
}

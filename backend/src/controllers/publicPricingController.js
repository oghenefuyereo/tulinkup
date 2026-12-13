"use strict";

const { getPlatformSettings } = require("../services/platformSettingsService");

function publicPricing(settings) {
  return {
    currency: settings.currency,
    pricingVersion: settings.pricingVersion,
    minPrivateHourlyRateCents: settings.minPrivateHourlyRateCents,
    maxPrivateHourlyRateCents: settings.maxPrivateHourlyRateCents,
    minGroupPriceCents: settings.minGroupPriceCents,
    maxGroupPriceCents: settings.maxGroupPriceCents,
    minGroupCapacity: settings.minGroupCapacity,
    maxGroupStudents: settings.maxGroupStudents,
    maxGroupRevenueCents: settings.maxGroupRevenueCents,
    platformCommissionPercent: settings.platformCommissionPercent,
    tutorRevenuePercent: settings.tutorRevenuePercent,
    freeTutoringEnabled: settings.freeTutoringEnabled,
    paidTutoringEnabled: settings.paidTutoringEnabled,
  };
}
async function getPublicPricing(req,res) {
  res.set("Cache-Control","no-store");
  if (Object.keys(req.query || {}).length) return res.status(400).json({success:false,message:"Unsupported query."});
  try {
    return res.status(200).json({success:true,pricing:publicPricing(await getPlatformSettings())});
  } catch {
    return res.status(503).json({success:false,message:"Pricing configuration currently unavailable."});
  }
}
module.exports={getPublicPricing,publicPricing};

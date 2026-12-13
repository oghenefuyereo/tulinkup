"use strict";

const { updateAdminPricing } = require("../services/adminPricingUpdateService");
const { EDITING_ENABLED } = require("../services/adminPricingPolicy");

const {
  getPlatformSettings,
} = require("../services/platformSettingsService");

// Retrieve the current platform configuration for administrators.
async function getAdminPlatformSettings(req, res) {
  res.set("Cache-Control", "no-store");

  if (req.user?.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Administrator access is required.",
    });
  }

  if (Object.keys(req.query || {}).length !== 0) {
    return res.status(400).json({
      success: false,
      message: "Query parameters are not supported.",
    });
  }

  try {
    const settings = await getPlatformSettings();

    // Return only the configuration needed by the dashboard.
    return res.status(200).json({
      success: true,
      settings: {
        pricingVersion: settings.pricingVersion,
        pricingEditingEnabled: EDITING_ENABLED && settings.pricingEditingReady && req.user.adminAccess?.tier === "super_admin" && settings.pricingVersion !== null && !settings.paidTutoringEnabled && !settings.tutorTransfersEnabled,
        currency: settings.currency,

        minPrivateHourlyRateCents:
          settings.minPrivateHourlyRateCents,

        maxPrivateHourlyRateCents:
          settings.maxPrivateHourlyRateCents,

        maxPrivateStudents:
          settings.maxPrivateStudents,

        minGroupPriceCents:
          settings.minGroupPriceCents,

        maxGroupPriceCents:
          settings.maxGroupPriceCents,

        minGroupCapacity:
          settings.minGroupCapacity,

        maxGroupStudents:
          settings.maxGroupStudents,

        maxGroupRevenueCents:
          settings.maxGroupRevenueCents,

        platformCommissionPercent:
          settings.platformCommissionPercent,

        tutorRevenuePercent:
          settings.tutorRevenuePercent,

        freeTutoringEnabled:
          settings.freeTutoringEnabled,

        paidTutoringEnabled:
          settings.paidTutoringEnabled,

        tutorTransfersEnabled:
          settings.tutorTransfersEnabled,
      },
    });
  } catch {
    return res.status(503).json({
      success: false,
      message: "Platform settings are currently unavailable.",
    });
  }
}

async function changeAdminPricing(req, res) {
  res.set("Cache-Control", "no-store");
  if (req.user?.role !== "admin" || req.user.adminAccess?.tier !== "super_admin") {
    return res.status(403).json({ success: false, message: "Super Administrator access required." });
  }
  if (!req.is("application/json")) return res.status(415).json({ success: false, message: "JSON required." });
  if (Object.keys(req.query || {}).length) return res.status(400).json({ success: false, message: "Unsupported query." });
  try {
    const settings = await updateAdminPricing(req.user, req.body, req.get("X-Admin-Step-Up"));
    return res.status(200).json({ success: true, settings });
  } catch (error) {
    const status = [400,403,409,503].includes(error.statusCode) ? error.statusCode : 503;
    const message = error.code === "ADMIN_COMMIT_UNCERTAIN"
      ? "Save outcome requires verification. Refresh before retrying."
      : status === 503 ? "Pricing editing is currently unavailable." : error.message;
    return res.status(status).json({ success: false, message,
      ...(["ADMIN_STEP_UP_REQUIRED","ADMIN_COMMIT_UNCERTAIN"].includes(error.code) ? { code: error.code } : {}) });
  }
}

module.exports = {
  getAdminPlatformSettings,
  changeAdminPricing,
};

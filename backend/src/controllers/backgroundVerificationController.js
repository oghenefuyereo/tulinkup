"use strict";
const service = require("../services/backgroundVerificationService");
function emptyBody(req) {
  return req.body === undefined || (req.body !== null &&
    typeof req.body === "object" && !Array.isArray(req.body) && Object.keys(req.body).length === 0);
}
function endpoint(role, operation) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.user?.role !== role || !req.user?.userId) {
      return res.status(403).json({ success: false, message: "Access denied." });
    }
    if (req.method === "POST" && !emptyBody(req)) {
      return res.status(400).json({ success: false, message: "Unexpected request body." });
    }
    try {
      const data = await operation(req);
      return res.status(data.created ? 201 : 200).json({ success: true, environment: "test", ...data });
    } catch (error) {
      const code = [400, 403, 404, 409, 429, 503].includes(error?.statusCode) ? error.statusCode : 503;
      const messages = {
        400: "Invalid request.", 403: "Access denied.", 404: "Request not found.",
        409: "Review status has changed. Refresh and try again.",
        429: "Too many requests. Try again later.",
        503: error?.code === "VERIFICATION_COMMIT_UNCERTAIN"
          ? "The outcome requires confirmation. Refresh before retrying."
          : "Background verification sandbox is unavailable. Refresh before retrying."
      };
      if (code === 503) {
        console.error("Background verification request unavailable.", {
          reason: error?.code === "BACKGROUND_SANDBOX_DISABLED"
            ? "SANDBOX_DISABLED"
            : "REQUEST_FAILED",
          sqlState: /^[A-Z0-9]{5}$/.test(error?.code || "")
            ? error.code
            : null,
          constraint: /^[a-z0-9_]{1,63}$/.test(error?.constraint || "")
            ? error.constraint
            : null
        });
      }
      const safeCode = ["VERIFICATION_COMMIT_UNCERTAIN", "BACKGROUND_SANDBOX_DISABLED"].includes(error?.code)
        ? error.code : undefined;
      return res.status(code).json({ success: false, message: messages[code], ...(safeCode ? { code: safeCode } : {}) });
    }
  };
}
module.exports = {
  listTutor: endpoint("tutor", req => service.listTutorBackground(req.user)),
  startManual: endpoint("tutor", req => service.startBackgroundVerification(req.user, "manual")),

  listReviews: endpoint("admin", async req => ({ verifications: await service.listBackgroundReviews(req.user) })),
  review: endpoint("admin", async req => ({ verification: await service.reviewBackgroundVerification(req.user, req.params.id, req.params.action) }))
};

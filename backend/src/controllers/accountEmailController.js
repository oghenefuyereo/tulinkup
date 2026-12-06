"use strict";
const service = require("../services/accountEmailService");
function endpoint(handler) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const result = await handler(req.body || {}, req.ip);
      return res.json({ success: true, ...(typeof result === "string" ? { message: result } : result) });
    } catch (error) {
      const status = [400, 429, 503].includes(error.status) ? error.status : 500;
      if (status === 500) console.error("Account email request failed.");
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to complete the request." : error.message,
        ...(error.code === "PASSWORD_REQUIRED" ? { code: error.code } : {})
      });
    }
  };
}
module.exports = {
  requestVerification: endpoint(async (body, source) => {
    await service.requestAccountEmail(body.email, "verify", source);
    return service.genericMessage;
  }),
  forgotPassword: endpoint(async (body, source) => {
    await service.requestAccountEmail(body.email, "reset", source);
    return service.genericMessage;
  }),
  verifyEmail: endpoint(async (body, source) => {
    await service.consumeVerification(body, source);
    return "Your email address has been verified. Please sign in.";
  }),
  resetRequirements: endpoint((body, source) => service.getResetRequirements(body.token, source)),
  resetPassword: endpoint(async (body, source) => {
    await service.consumeReset(body, source);
    return "Password changed. Please sign in again.";
  })
};

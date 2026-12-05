"use strict";
const service = require("../services/accountEmailService");
function endpoint(handler) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const message = await handler(req.body || {});
      return res.json({ success: true, message });
    } catch (error) {
      const status = [400, 429, 503].includes(error.status) ? error.status : 500;
      if (status === 500) console.error("Account email request failed.");
      return res.status(status).json({
        success: false,
        message: status === 500 ? "Unable to complete the request." : error.message
      });
    }
  };
}
module.exports = {
  requestVerification: endpoint(body => {
    service.requestAccountEmail(body.email, "verify");
    return service.genericMessage;
  }),
  forgotPassword: endpoint(body => {
    service.requestAccountEmail(body.email, "reset");
    return service.genericMessage;
  }),
  verifyEmail: endpoint(async body => {
    await service.consumeAccountToken(body.token, "verify");
    return "Your email address has been verified.";
  }),
  resetPassword: endpoint(async body => {
    await service.consumeAccountToken(body.token, "reset", body.password);
    return "Password changed. Please sign in again.";
  })
};

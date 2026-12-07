"use strict";

const { admitInvitation } = require("../services/authAttemptService");
const { securityError } = require("../services/adminPermissions");
const service = require("../services/adminManagementService");

function endpoint(operation, status = 200) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const data = await operation(req);
      return res.status(status).json({ success: true, ...data });
    } catch (error) {
      const responseStatus = [400, 403, 404, 409, 429, 503].includes(error.statusCode) ? error.statusCode : 503;
      if (!error.statusCode) console.error("Administrator management request failed.");
      return res.status(responseStatus).json({
        success: false,
        message: error.statusCode === responseStatus ? error.message : "Administrator management unavailable.",
        ...(error.code === "ADMIN_STEP_UP_REQUIRED" ? { code: error.code } : {}),
      });
    }
  };
}

module.exports = {
  list: endpoint(req => service.list(req.user)),
  securityEvents: endpoint(req => service.listSecurityEvents(req.user)),
  invite: endpoint(req => service.invite(req.user, req.body, req.get("X-Admin-Step-Up")), 201),
  revokeInvite: endpoint(req => service.revokeInvite(req.user, req.params.id, req.get("X-Admin-Step-Up"))),
  resendInvite: endpoint(req => service.invite(req.user, null, req.get("X-Admin-Step-Up"), req.params.id)),
  createRole: endpoint(req => service.manageRole(req.user, null, req.body, req.get("X-Admin-Step-Up"), "create"), 201),
  updateRole: endpoint(req => service.manageRole(req.user, req.params.id, req.body, req.get("X-Admin-Step-Up"), "update")),
  retireRole: endpoint(req => service.manageRole(req.user, req.params.id, req.body, req.get("X-Admin-Step-Up"), "retire")),
  manageStaff: endpoint(req => service.manageStaff(req.user, req.params.id, req.body, req.get("X-Admin-Step-Up"))),
  acceptInvite: endpoint(async req => {
    if (process.env.ADMIN_INVITATIONS_ENABLED === "true" && !await admitInvitation(req.ip)) {
      throw securityError("Too many invitation requests. Try again later.", 429);
    }
    return service.acceptInvite(req.body);
  }, 201),
  changeAdministrator: endpoint(req => service.changeAdministrator(req.user, req.params.id, req.body, req.get("X-Admin-Step-Up"))),
};

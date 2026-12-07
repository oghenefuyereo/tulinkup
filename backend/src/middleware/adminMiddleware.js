"use strict";

const { hasAdminPermission } = require("../services/adminPermissions");

function denied(res) {
  return res.status(403).json({ success: false, error: "Administrator access required." });
}

function requireAdmin(req, res, next) {
  return req.user?.role === "admin" && req.user.adminAccess ? next() : denied(res);
}

function requirePermission(...permissions) {
  return (req, res, next) => permissions.some(permission => hasAdminPermission(req.user, permission)) ? next() : denied(res);
}

function requireSuperAdmin(req, res, next) {
  return req.user?.role === "admin" && req.user.adminAccess?.tier === "super_admin" ? next() : denied(res);
}

module.exports = { requireAdmin, requirePermission, requireSuperAdmin };

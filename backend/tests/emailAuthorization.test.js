"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { createHmac, randomUUID } = require("node:crypto");

const secret = "synthetic-email-authorization-test";
process.env.JWT_SECRET = secret;
const roles = { "1": "student", "2": "tutor", "3": "admin" };
let verifiedAt;

function mockModule(path, exports) {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

mockModule("../src/config/db", {
  async query(_sql, [id]) {
    if (_sql.trimStart().startsWith("UPDATE public.admin_mfa_sessions")) return { rowCount: 1 };
    return { rows: [{ id, role: roles[id], account_status: "active", session_version: 0, email_verified_at: verifiedAt, admin_tier: "super_admin" }] };
  },
});

const controller = (_req, res) => res.json({ reached: true });
for (const name of [
  "bookingController", "groupClassController", "liveSessionController", "paymentController",
  "stripeConnectController", "messagingController", "adminController", "adminAuditController",
  "adminTutorApprovalController", "adminAccountStatusController", "adminMonitoringController",
  "adminPlatformSettingsController", "adminMessageReportController", "backgroundVerificationController",
]) {
  mockModule("../src/controllers/" + name, new Proxy({}, { get: () => controller }));
}
mockModule("../src/realtime/socketTicketService", { createSocketTicket: () => ({ mockTicket: true }) });

function request(router, method, url, token) {
  return new Promise((resolve, reject) => {
    const req = { method, url, headers: token ? { authorization: "Bearer " + token } : {} };
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(data) { resolve({ status: this.statusCode, data }); },
    };
    router.handle(req, res, error => reject(error ?? new Error("No matching route")));
  });
}

test("enablement restricts previously issued JWTs at each protected API boundary", async () => {
  const routes = [
    ["booking", "POST", "/", "1"],
    ["groupClass", "POST", "/1/enroll", "1"],
    ["groupClass", "PATCH", "/1/status", "2"],
    ["messaging", "POST", "/conversations/1/messages", "1"],
    ["realtime", "POST", "/ticket", "2"],
    ["liveSession", "POST", "/start", "2"],
    ["liveSession", "POST", "/join", "1"],
    ["payment", "POST", "/checkout", "1"],
    ["stripeConnect", "POST", "/onboarding", "2"],
    ["admin", "GET", "/dashboard", "3"],
  ];
  for (const [name, method, url, id] of routes) {
    const router = require("../src/routes/" + name + "Routes");
    const key = roles[id] === "admin" ? createHmac("sha256", secret).update("tulinkup:admin-mfa-session:v2").digest() : secret;
    const token = jwt.sign({ role: roles[id], userId: id, sessionVersion: 0 }, key, { expiresIn: "1h", jwtid: randomUUID() });
    delete process.env.EMAIL_VERIFICATION_REQUIRED;
    verifiedAt = null;
    assert.equal((await request(router, method, url, token)).status, name === "admin" ? 403 : 200, name);
    process.env.EMAIL_VERIFICATION_REQUIRED = "true";
    const denied = await request(router, method, url, token);
    assert.equal(denied.status, 403, name);
    if (name !== "admin") assert.equal(denied.data.code, "EMAIL_VERIFICATION_REQUIRED");
    verifiedAt = new Date();
    assert.equal((await request(router, method, url, token)).status, 200, name);
  }
  assert.equal((await request(require("../src/routes/groupClassRoutes"), "GET", "/")).status, 200);
});

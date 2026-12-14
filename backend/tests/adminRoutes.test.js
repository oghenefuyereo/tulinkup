"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");

const secret = "local-admin-route-test";
process.env.JWT_SECRET = secret;

function mockModule(path, exports) {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

const accounts = new Map([
  ["1", { id: "1", role: "admin", admin_tier: "super_admin", email_verified_at: "2026-01-01", account_status: "active", session_version: 1 }],
  ["2", { id: "2", role: "tutor", account_status: "active", session_version: 1 }],
  ["3", { id: "3", role: "student", account_status: "active", session_version: 1 }],
  ["4", { id: "4", role: "admin", admin_tier: "super_admin", email_verified_at: "2026-01-01", account_status: "suspended", session_version: 1 }],
]);

mockModule("../src/config/db", {
  async query(_sql, [id]) {
    if (_sql.trimStart().startsWith("UPDATE public.admin_mfa_sessions")) return { rowCount: 1 };
    const account = accounts.get(id);
    return { rows: account ? [account] : [] };
  },
});

function controller(req, res) {
  res.json({ reachedController: true, role: req.user?.role });
}

// Exercise the real Express router and auth middleware without database writes.
for (const name of [
  "adminController", "adminAuditController", "adminTutorApprovalController",
  "adminAccountStatusController", "adminMonitoringController",
  "adminPlatformSettingsController", "adminMessageReportController",
  "backgroundVerificationController", "adminManagementController",
  "adminTutorApplicationController",
  "adminTutorProfileReviewController",
  "adminTutorIdentityReviewController",
  "adminTutorBackgroundReviewController",
  "adminTutorPrivateNotesController",
  "adminTutorReviewHistoryController",
  "adminTutorInformationRequestController",
  "adminCampusVolunteerController",
]) {
  mockModule("../src/controllers/" + name, new Proxy({}, { get: () => controller }));
}

const router = require("../src/routes/adminRoutes");

function sign(userId, options = {}) {
  const { role, sessionVersion = 1, expiresIn = "1h" } = options;
  const signedRole = role ?? accounts.get(userId).role;
  const key = signedRole === "admin"
    ? createHmac("sha256", secret).update("tulinkup:admin-mfa-session:v2").digest() : secret;
  return jwt.sign({ userId, role: signedRole, sessionVersion }, key, { expiresIn, jwtid: randomUUID() });
}

function request(method, url, token) {
  return new Promise((resolve, reject) => {
    const req = { method, url, headers: token ? { authorization: "Bearer " + token } : {} };
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    router.handle(req, res, error => reject(error ?? new Error("No matching admin handler")));
  });
}

test("every registered admin endpoint independently rejects unauthorized requests", async () => {
  const cases = [
    ["missing session", undefined, 401],
    ["invalid token", "invalid", 401],
    ["expired admin", sign("1", { expiresIn: -1 }), 401],
    ["revoked admin session", sign("1", { sessionVersion: 0 }), 401],
    ["tutor", sign("2"), 403],
    ["student", sign("3"), 403],
    ["admin claim with current tutor role", sign("2", { role: "admin" }), 403],
    ["suspended admin", sign("4"), 403],
  ];

  const routes = router.stack.flatMap(({ route }) =>
    route ? Object.keys(route.methods).map(method => [
      method.toUpperCase(),
      route.path.replace(/:action/g, "start-review").replace(/:\w+/g, "1"),
    ]) : []
  );
  assert.ok(routes.some(([, path]) => path === "/background-verifications/1/start-review"));

  for (const [method, path] of routes) {
    for (const [name, token, status] of cases) {
      const result = await request(method, path, token);
      assert.equal(result.status, status, method + " " + path + " for " + name);
      assert.equal(result.body.reachedController, undefined);
    }

    const result = await request(method, path, sign("1"));
    assert.deepEqual(result, { status: 200, body: { reachedController: true, role: "admin" } });
  }
});

test("assigned permissions grant only the corresponding administrator routes", async () => {
  const account = { id: "5", role: "admin", account_status: "active", session_version: 1,
    email_verified_at: "2026-01-01", admin_tier: "admin", admin_permissions: ["bookings.read"] };
  accounts.set("5", account);
  assert.equal((await request("GET", "/bookings", sign("5"))).status, 200);
  for (const [method, path] of [
    ["GET", "/campus/volunteer-applications"],
    ["PATCH", "/campus/volunteer-applications/1/decision"],
    ["GET", "/campus/volunteer-applications/1/review-history"],
    ["GET", "/dashboard"], ["GET", "/audit-logs"], ["GET", "/security-events"],
    ["GET", "/administrators"], ["POST", "/administrator-invitations"],
    ["PATCH", "/administrators/1"], ["PATCH", "/users/2/status"],
    ["POST", "/background-verifications/1/approve"], ["PATCH", "/message-reports/1/status"],
  ]) assert.equal((await request(method, path, sign("5"))).status, 403, path);
  account.session_version++;
  account.admin_permissions = [];
  assert.equal((await request("GET", "/bookings", sign("5"))).status, 401);
  assert.equal((await request("GET", "/bookings", sign("5", { sessionVersion: 2 }))).status, 403);
});

test("settings reader can read but only a Super Administrator can reach pricing writes", async () => {
  const account={id:"6",role:"admin",account_status:"active",session_version:1,email_verified_at:"2026-01-01",
    admin_tier:"admin",admin_permissions:["settings.read"]};
  accounts.set("6",account);
  assert.equal((await request("GET","/settings",sign("6"))).status,200);
  assert.equal((await request("PATCH","/settings",sign("6"))).status,403);
  assert.equal((await request("PATCH","/settings",sign("1"))).status,200);
});

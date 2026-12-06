"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const secret = "local-admin-route-test";
process.env.JWT_SECRET = secret;

function mockModule(path, exports) {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

const accounts = new Map([
  ["1", { id: "1", role: "admin", account_status: "active", session_version: 1 }],
  ["2", { id: "2", role: "tutor", account_status: "active", session_version: 1 }],
  ["3", { id: "3", role: "student", account_status: "active", session_version: 1 }],
  ["4", { id: "4", role: "admin", account_status: "suspended", session_version: 1 }],
]);

mockModule("../src/config/db", {
  async query(_sql, [id]) {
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
  "backgroundVerificationController",
]) {
  mockModule("../src/controllers/" + name, new Proxy({}, { get: () => controller }));
}

const router = require("../src/routes/adminRoutes");

function sign(userId, options = {}) {
  const { role, sessionVersion = 1, expiresIn = "1h" } = options;
  return jwt.sign({ userId, role: role ?? accounts.get(userId).role, sessionVersion }, secret, { expiresIn });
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

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { createHmac, randomUUID } = require("node:crypto");

const secret = "synthetic-messaging-access-test-secret";
process.env.JWT_SECRET = secret;

const roles = { "1": "admin", "2": "student", "3": "tutor" };

function mockModule(path, exports) {
  const filename = require.resolve(path);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

mockModule("../src/config/db", {
  async query(_sql, [id]) {
    if (_sql.trimStart().startsWith("UPDATE public.admin_mfa_sessions")) return { rowCount: 1 };
    return { rows: roles[id] ? [{ id, role: roles[id], admin_tier: "super_admin", email_verified_at: "2026-01-01", account_status: "active", session_version: 1 }] : [] };
  },
});
mockModule("../src/controllers/messagingController", new Proxy({}, {
  get: () => (req, res) => res.json({ role: req.user.role }),
}));
mockModule("../src/realtime/socketTicketService", {
  createSocketTicket: ({ role }) => ({ role }),
});

const messaging = require("../src/routes/messagingRoutes");
const realtime = require("../src/routes/realtimeRoutes");

function request(router, method, url, id) {
  const key = roles[id] === "admin" ? createHmac("sha256", secret).update("tulinkup:admin-mfa-session:v2").digest() : secret;
  const token = id && jwt.sign({ userId: id, role: roles[id], sessionVersion: 1 }, key, { expiresIn: "1h", jwtid: randomUUID() });
  return new Promise((resolve, reject) => {
    const req = { method, url, headers: token ? { authorization: "Bearer " + token } : {} };
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    router.handle(req, res, error => reject(error ?? new Error("No matching messaging route")));
  });
}

test("private messages and realtime tickets reject administrators and guests", async () => {
  const routes = [
    [realtime, "POST", "/ticket"],
    ...messaging.stack.flatMap(({ route }) => route
      ? Object.keys(route.methods).map(method => [messaging, method.toUpperCase(), route.path.replace(/:\w+/g, "1")])
      : []),
  ];
  assert.ok(routes.some(([, method, path]) => method === "POST" && path === "/conversations/1/messages"));
  for (const [router, method, path] of routes) {
    assert.equal((await request(router, method, path)).status, 401, path);
    const denied = await request(router, method, path, "1");
    assert.equal(denied.status, 403, path);
    assert.equal(denied.body.success, false);
    for (const id of ["2", "3"]) {
      const allowed = await request(router, method, path, id);
      assert.equal(allowed.status, 200, path);
      assert.equal(allowed.body.role, roles[id]);
    }
  }
});

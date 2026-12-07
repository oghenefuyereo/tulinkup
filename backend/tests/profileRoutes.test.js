"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { createHmac, randomUUID } = require("node:crypto");

const secret = "synthetic-profile-test-secret";
process.env.JWT_SECRET = secret;

const roles = { "1": "admin", "2": "tutor", "3": "student" };
const updates = [];
const dbPath = require.resolve("../src/config/db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, [id]) {
    if (sql.trimStart().startsWith("UPDATE public.admin_mfa_sessions")) return { rowCount: 1 };
      assert.match(sql, /SELECT id, role, account_status, session_version/);
      return { rows: roles[id] ? [{ id, role: roles[id], admin_tier: "super_admin", email_verified_at: "2026-01-01", account_status: "active", session_version: 1 }] : [] };
    },
    async connect() {
      return {
        async query(sql, params) {
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return;
          assert.match(sql, /UPDATE public\.users\s+SET full_name = \$1, phone = \$2\s+WHERE id = \$3 AND role = \$4\s+AND account_status = 'active'/);
          updates.push(params);
          return { rows: [{ id: params[2], role: params[3], full_name: params[0], phone: params[1] }] };
        },
        release() {},
      };
    },
  },
};

const router = require("../src/routes/profileRoutes");
const account = { scope: "account", fullName: "Example User", phone: "123" };

function sign(id, overrides = {}) {
  const claims = { userId: id, role: roles[id], sessionVersion: 1, ...overrides };
  const key = claims.role === "admin" ? createHmac("sha256", secret).update("tulinkup:admin-mfa-session:v2").digest() : secret;
  return jwt.sign(claims, key, { expiresIn: "1h", jwtid: randomUUID() });
}

function update(token, body) {
  return new Promise((resolve, reject) => {
    const req = { method: "PUT", url: "/", body, headers: token ? { authorization: "Bearer " + token } : {} };
    const res = {
      statusCode: 200,
      set() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(data) { resolve({ status: this.statusCode, data }); },
    };
    router.handle(req, res, error => reject(error ?? new Error("No matching profile route")));
  });
}

test("profile updates target the verified user's active account", async () => {
  for (const id of Object.keys(roles)) {
    const body = roles[id] === "student" ? { fullName: account.fullName, phone: account.phone } : account;
    const result = await update(sign(id), body);
    assert.equal(result.status, 200);
    assert.deepEqual(updates.at(-1), [account.fullName, account.phone, id, roles[id]]);
    if (roles[id] === "admin") {
      assert.deepEqual(result.data, { success: true, message: "Profile updated successfully." });
    }
  }
});

test("direct API requests cannot update profiles without authorization or change privileged fields", async () => {
  const admin = sign("1");
  const cases = [
    [undefined, account, 401],
    ["invalid", account, 401],
    [sign("1", { sessionVersion: 0 }), account, 401],
    [sign("2", { role: "admin" }), account, 403],
    [sign("3"), account, 403],
    [admin, { scope: "professional" }, 403],
    [admin, { fullName: account.fullName, phone: account.phone }, 403],
    ...["userId", "role", "account_status", "email_verified_at", "isAdmin", "title"].map(field =>
      [admin, { ...account, [field]: "1" }, 400]),
  ];

  const before = updates.length;
  for (const [token, body, expected] of cases) {
    assert.equal((await update(token, body)).status, expected, JSON.stringify(body));
  }
  assert.equal(updates.length, before);
});

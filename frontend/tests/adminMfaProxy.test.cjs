"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const origin = "https://admin.fixture.example";
function load(file, imports = {}, globals = {}) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, require: id => imports[id], URL, AbortSignal,
    process: { env: { APP_ORIGIN: origin, API_URL: "https://api.fixture.example", NODE_ENV: "production" } }, ...globals,
  });
  return exports;
}
const security = load("lib/authMutationSecurity.js");
const baseImports = { "next/server": { NextResponse }, "@/lib/authMutationSecurity": security };
function request(path, body, site = origin) {
  return new Request(origin + path, { method: "POST", headers: {
    Origin: site, "Content-Type": "application/json",
  }, body: JSON.stringify(body) });
}

test("administrator password response is a scoped HttpOnly pending cookie and participant login is unchanged", async () => {
  let admin = true;
  const { POST } = load("app/api/auth/login/route.js", baseImports, {
    fetch: async () => admin
      ? Response.json({ mfaRequired: true, pendingToken: "synthetic-pending" }, { status: 202 })
      : Response.json({ token: "synthetic-student-session", user: { role: "student" } }),
  });
  const body = { email: "fixture@example.test", password: "synthetic" };
  const pending = await POST(request("/api/auth/login", body));
  assert.equal(pending.status, 202);
  assert.deepEqual(await pending.json(), { mfaRequired: true });
  const pendingCookie = pending.headers.get("set-cookie");
  assert.match(pendingCookie, /tulinkup_admin_pending=synthetic-pending/);
  assert.match(pendingCookie, /Path=\/api\/auth\/admin-mfa/);
  assert.match(pendingCookie, /HttpOnly/);
  assert.doesNotMatch(pendingCookie, /tulinkup_token=synthetic-pending/);
  admin = false;
  const participant = await POST(request("/api/auth/login", body));
  assert.equal((await participant.json()).user.role, "student");
  assert.match(participant.headers.get("set-cookie"), /tulinkup_token=synthetic-student-session/);
});

test("MFA finish uses the server-held challenge, rejects foreign origin and hides the issued bearer", async () => {
  let sent = 0;
  const { POST } = load("app/api/auth/admin-mfa/[operation]/route.js", {
    ...baseImports, "next/headers": { cookies: async () => ({ get: () => ({ value: "server-pending" }) }) },
  }, {
    fetch: async (url, options) => {
      sent++;
      assert.equal(url, "https://api.fixture.example/api/auth/admin-mfa/finish");
      assert.equal(JSON.parse(options.body).challenge, "server-pending");
      assert.equal(options.cache, "no-store");
      return Response.json({ success: true, token: "synthetic-admin-session" });
    },
  });
  const context = { params: { operation: "finish" } };
  const path = "/api/auth/admin-mfa/finish";
  const denied = await POST(request(path, {}, "https://foreign.fixture.example"), context);
  assert.equal(denied.status, 403);
  assert.equal(sent, 0);
  const accepted = await POST(request(path, { challenge: "client-supplied" }), context);
  assert.deepEqual(await accepted.json(), { success: true });
  assert.match(accepted.headers.get("set-cookie"), /tulinkup_token=synthetic-admin-session/);
  assert.match(accepted.headers.get("set-cookie"), /tulinkup_admin_pending=;/);
});

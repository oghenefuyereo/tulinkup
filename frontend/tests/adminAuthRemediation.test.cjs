"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");
const { NextResponse } = require("next/server");

const origin = "https://app.fixture.example";
function load(file, imports = {}, globals = {}) {
  const source = readFileSync(path.join(__dirname, "../src", file), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, {
    exports, require: id => Object.hasOwn(imports, id) ? imports[id] : require(id),
    URL, AbortSignal, process: { env: { APP_ORIGIN: origin, API_URL: "https://api.fixture.example", NODE_ENV: "production" } },
    ...globals,
  });
  return exports;
}
const authSecurity = load("lib/authMutationSecurity.js");

test("invitation form uses POST and disables all credential fields in pre-hydration HTML", () => {
  const { default: Invitation } = load("components/AcceptAdministratorInvitation.js", {
    "@/components/AuthCard": load("components/AuthCard.jsx"),
    "next/link": ({ href, children }) => React.createElement("a", { href }, children),
  });
  const html = renderToStaticMarkup(React.createElement(Invitation));
  assert.match(html, /<form[^>]*method="post"/);
  const fields = html.match(/<input[^>]+>/g);
  assert.equal(fields.length, 1);
  assert.doesNotMatch(html, /name="(?:email|role|fullName)"/);
  for (const field of fields) assert.match(field, /disabled/);
  assert.match(html, /<button[^>]*disabled/);
});

test("login proxy rejects missing, mismatched and cross-site origins and non-JSON bodies", async () => {
  let calls = 0;
  const { POST } = load("app/api/auth/login/route.js", {
    "@/lib/authMutationSecurity": authSecurity, "next/server": { NextResponse },
  }, { fetch: () => { calls++; throw new Error("Unexpected forwarding"); } });
  for (const [headers, status] of [
    [{ "Content-Type": "application/json" }, 403],
    [{ Origin: "https://foreign.fixture.example", "Content-Type": "application/json" }, 403],
    [{ Origin: origin, "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" }, 403],
    [{ Origin: origin, "Content-Type": "text/plain" }, 415],
  ]) {
    const response = await POST(new Request(origin + "/api/auth/login", { method: "POST", headers, body: "{}" }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(calls, 0);
});

test("logout proxy forwards the server-held bearer, clears only after acknowledged revocation", async () => {
  let status = 503;
  let calls = 0;
  const { POST } = load("app/api/auth/logout/route.js", {
    "@/lib/authMutationSecurity": authSecurity, "next/server": { NextResponse },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "synthetic-cookie" }) }) },
  }, {
    async fetch(url, options) {
      calls++;
      assert.equal(url, "https://api.fixture.example/api/auth/logout");
      assert.equal(options.headers.Authorization, "Bearer synthetic-cookie");
      assert.equal(options.cache, "no-store");
      return new Response(null, { status });
    },
  });
  const request = requestOrigin => new Request(origin + "/api/auth/logout", {
    method: "POST", headers: { Origin: requestOrigin },
  });
  assert.equal((await POST(request("https://foreign.fixture.example"))).status, 403);
  assert.equal(calls, 0);
  const failed = await POST(request(origin));
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("set-cookie"), null);
  status = 204;
  const completed = await POST(request(origin));
  assert.equal(completed.status, 200);
  assert.match(completed.headers.get("set-cookie"), /Max-Age=0/i);
});

test("administrator role, invitation resend and staff mutations forward only allowlisted paths and server-held credentials", async () => {
  const uuid = "00000000-0000-0000-0000-000000000007";
  const originSecurity = load("lib/adminMutationSecurity.js", {}, {
    process: { env: { ADMIN_ALLOWED_ORIGINS: origin, VERCEL: "1" } },
  });
  let forwarded;
  const { POST, PATCH } = load("app/api/admin/administrator-management/[[...path]]/route.js", {
    "@/lib/adminMutationSecurity": originSecurity,
    "next/headers": { cookies: async () => ({ get: () => ({ value: "synthetic-test-session" }) }) },
  }, { Response, fetch: async (url, options) => {
    forwarded = { url, options };
    return Response.json({ success: true });
  } });
  const invoke = (handler, method, parts, requestOrigin = origin) =>
    handler(new Request(origin + "/api/admin/administrator-management/" + parts.join("/"), {
      method, headers: { Origin: requestOrigin, "X-Admin-Step-Up": "synthetic-test-proof", Authorization: "wrong" }, body: "{}",
    }), { params: Promise.resolve({ path: parts }) });

  for (const [handler, method, parts, destination] of [
    [POST, "POST", ["invitations", uuid, "resend"], "/administrator-invitations/" + uuid + "/resend"],
    [PATCH, "PATCH", ["roles", uuid], "/administrator-roles/" + uuid],
    [POST, "POST", ["roles", uuid, "retire"], "/administrator-roles/" + uuid + "/retire"],
    [POST, "POST", ["administrators", "123", "access"], "/administrators/123/access"],
  ]) {
    assert.equal((await invoke(handler, method, parts, "https://foreign.fixture.example")).status, 403);
    assert.equal((await invoke(handler, method, [...parts, "other"])).status, 404);
    assert.equal((await invoke(handler, method, parts)).status, 200);
    assert.equal(forwarded.url, "https://api.fixture.example/api/admin" + destination);
    assert.equal(forwarded.options.headers.Authorization, "Bearer synthetic-test-session");
    assert.equal(forwarded.options.headers["X-Admin-Step-Up"], "synthetic-test-proof");
  }
});

test("department grants expose only their modules plus personal account security", () => {
  const navigation = load("lib/adminNavigation.js");
  const reviewer = { tier: "admin", permissions: ["audit.read"] };
  const tutorOperations = { tier: "admin", permissions: ["tutors.read", "tutors.approve"] };
  assert.equal(navigation.canVisitAdminPage(reviewer, "/dashboard/admin/audit-logs"), true);
  assert.equal(navigation.canVisitAdminPage(reviewer, "/dashboard/admin/administrators"), false);
  assert.equal(navigation.canVisitAdminPage(reviewer, "/dashboard/admin/background-verifications"), false);
  assert.equal(navigation.canVisitAdminPage(tutorOperations, "/dashboard/admin/tutor-approvals"), true);
  assert.equal(navigation.canVisitAdminPage(tutorOperations, "/dashboard/admin/students"), false);
  assert.equal(navigation.canVisitAdminPage(tutorOperations, "/dashboard/admin/security"), true);
});

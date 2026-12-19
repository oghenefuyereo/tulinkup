"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

require("next/dist/server/node-environment");
const { NextRequest, NextResponse } = require("next/server");
const { unstable_doesMiddlewareMatch } = require("next/experimental/testing/server");

function loadSource(file) {
  return readFileSync(path.join(__dirname, "../src", file), "utf8")
    .replace(/^import .*;$/gm, "")
    .replace(/^export /gm, "");
}

const source = loadSource("lib/adminNavigation.js") + loadSource("lib/session.js") + loadSource("proxy.js");
const origin = "https://tulinkup.example";
// The active tutor review route replaces the retired background review page.
const verification = "/dashboard/admin/tutor-approvals";
const retiredBackgroundReview = "/dashboard/admin/background-verifications";
const guestPages = ["/login", "/register", "/forgot-password"];

function setup(fetch) {
  return vm.runInNewContext(source + "\n({ proxy, config });", {
    NextResponse, fetch, URL, AbortSignal,
    process: { env: { API_URL: "https://api.example/" } },
  });
}

function request(url, token, headers) {
  const req = new NextRequest(origin + url, { headers });
  if (token) req.cookies.set("tulinkup_token", token);
  return req;
}

test("matches dashboard routes and guest pages while preserving authentication flows", () => {
  const { config } = setup();
  const matches = url => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
  for (const url of ["/dashboard/admin", verification, "/dashboard/admin/future/nested",
    "/dashboard/student/group-classes", "/dashboard/tutor/group-classes/42/edit",
    "/dashboard/group-classes/create", "/profile", "/messages", "/classroom/booking/42", ...guestPages]) {
    assert.equal(matches(url), true, url);
  }
  for (const url of [
    "/reset-password?token=reset", "/verify-email?token=verify",
    "/api/auth/reset-password", "/api/auth/verify-email", "/api/auth/logout",
    "/api/auth/login", "/api/auth/register", "/api/auth/forgot-password",
    "/api/auth/google/callback?code=oauth", "/api/auth/github/callback?code=oauth",
    "/api/auth/me", "/api/admin/background-verifications", "/dashboard/administrator",
  ]) {
    assert.equal(matches(url), false, url);
  }
});

test("restricted sessions redirect to verification while recovery and logout remain reachable", async () => {
  for (const role of ["student", "tutor", "admin"]) {
    const { proxy } = setup(async () => Response.json({ user: { role, verificationRequired: true } }));
    for (const page of ["/dashboard/" + role, verification, "/login", "/register", "/profile",
      "/messages?conversation=42", "/classroom/booking/42"]) {
      const response = await proxy(request(page, "opaque-session"));
      assert.equal(response.headers.get("location"), origin + "/verify-email");
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
    assert.equal((await proxy(request("/forgot-password", "opaque-session"))).headers.get("x-middleware-next"), "1");
  }
});

test("direct dashboard requests use the verified role and fixed same-origin destinations", async () => {
  for (const role of ["admin", "tutor", "student"]) {
    const { proxy } = setup(async (url, options) => {
      assert.equal(url, "https://api.example/api/auth/me");
      assert.equal(options.headers.Authorization, "Bearer opaque-session");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      return Response.json({ success: true, user: { id: 1, role, adminAccess: { tier: "super_admin" } } });
    });

    const response = await proxy(request(verification + "?next=https://other.example", "opaque-session"));
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (role === "admin") {
      assert.equal(response.headers.get("x-middleware-next"), "1");
    } else {
      assert.equal(response.status, 307);
      assert.equal(response.headers.get("location"), origin + "/dashboard/" + role);
      assert.equal(await response.text(), "");
      const destination = await proxy(request("/dashboard/" + role, "opaque-session"));
      assert.equal(destination.headers.get("x-middleware-next"), "1");
    }
  }
});

test("nested student and tutor dashboard requests enforce the role on RSC requests", async () => {
  const { proxy } = setup(async () => Response.json({ user: { role: "student" } }));
  const headers = { rsc: "1", "next-router-prefetch": "1" };
  const denied = await proxy(request("/dashboard/tutor/group-classes/42/edit", "student-session", headers));
  assert.equal(denied.headers.get("location"), origin + "/dashboard/student");
  const allowed = await proxy(request("/dashboard/student/group-classes", "student-session", headers));
  assert.equal(allowed.headers.get("x-middleware-next"), "1");
});

test("missing, expired and invalid sessions and validation failures fail closed", async () => {
  let callsWithoutCookie = 0;
  const failures = [
    [undefined, () => { callsWithoutCookie++; }],
    ["expired", () => Response.json({ message: "Invalid or expired token." }, { status: 401 })],
    ["revoked", () => Response.json({ message: "Session expired." }, { status: 401 })],
    ["invalid", () => Response.json({ message: "Account permissions changed." }, { status: 403 })],
    ["unknown-role", () => Response.json({ user: { role: "constructor" } })],
    ["unavailable", () => { throw new Error("Connection failed"); }],
  ];

  for (const [token, fetch] of failures) {
    const response = await setup(fetch).proxy(request(verification, token));
    assert.equal(response.status, 307, token);
    assert.equal(response.headers.get("location"), origin + "/login", token);
    assert.equal(response.headers.get("x-middleware-next"), null, token);
  }
  assert.equal(callsWithoutCookie, 0);
});

test("guest pages redirect each verified role to its dashboard", async () => {
  for (const role of ["admin", "tutor", "student"]) {
    const { proxy } = setup(async () => Response.json({ user: { role } }));

    for (const page of guestPages) {
      const response = await proxy(request(page + "?next=https://other.example", "opaque-session"));
      assert.equal(response.status, 307, page);
      assert.equal(response.headers.get("location"), origin + "/dashboard/" + role);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }

    const dashboard = await proxy(request("/dashboard/" + role, "opaque-session"));
    assert.equal(dashboard.headers.get("x-middleware-next"), "1");
  }
});

test("guest pages stay accessible without a verified session, including after a dashboard redirect", async () => {
  let callsWithoutCookie = 0;
  const cases = [
    [undefined, () => { callsWithoutCookie++; }],
    ["invalid", () => Response.json({ user: null }, { status: 401 })],
    ["expired", () => Response.json({ message: "Invalid or expired token." }, { status: 401 })],
    ["revoked", () => Response.json({ message: "Session expired." }, { status: 401 })],
    ["changed-role", () => Response.json({ message: "Account permissions changed." }, { status: 403 })],
    ["backend-error", () => new Response(null, { status: 503 })],
    ["network-error", () => { throw new Error("Connection failed"); }],
  ];

  for (const [token, fetch] of cases) {
    const { proxy } = setup(fetch);
    const dashboard = await proxy(request(verification, token));
    assert.equal(dashboard.headers.get("location"), origin + "/login");

    for (const page of guestPages) {
      const response = await proxy(request(page, token));
      assert.equal(response.headers.get("x-middleware-next"), "1", page + " " + token);
      assert.equal(response.headers.get("location"), null);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    }
  }
  assert.equal(callsWithoutCookie, 0);
});

test("administrator dashboard paths require the assigned permission or Super Admin tier", async () => {
  const { proxy } = setup(async () => Response.json({
    user: { role: "admin", adminAccess: { tier: "admin", permissions: ["bookings.read"] } },
  }));
  const allowed = await proxy(request("/dashboard/admin/bookings", "session"));
  assert.equal(allowed.headers.get("x-middleware-next"), "1");
  for (const page of ["/dashboard/admin/administrators", "/dashboard/admin/audit-logs", verification]) {
    const denied = await proxy(request(page, "session"));
    assert.equal(denied.headers.get("location"), origin + "/dashboard/admin");
  }
});

test("retired administrator background review route cannot be entered even by a Super Admin", async () => {
  for (const role of ["admin", "student", "tutor"]) {
    const { proxy } = setup(async () => Response.json({
      user: { role, adminAccess: { tier: "super_admin" } },
    }));
    const response = await proxy(request(retiredBackgroundReview + "?next=https://other.example", "session"));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), origin + "/dashboard/" + role);
    assert.equal(response.headers.get("x-middleware-next"), null);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});

test("shared personal workspaces never change the authenticated dashboard role", async () => {
  for (const mode of ["learner", "educator", "professional"]) {
    for (const role of ["student", "tutor", "admin"]) {
      const { proxy, config } = setup(async () => Response.json({user:{role}}));
      const url = "/dashboard/workspace/" + mode;
      assert.equal(unstable_doesMiddlewareMatch({config,nextConfig:{},url}), true);
      const response = await proxy(request(url, "session"));
      if (role === "admin") assert.equal(response.headers.get("location"), origin + "/dashboard/admin");
      else assert.equal(response.headers.get("x-middleware-next"), "1");
    }
    const absent = await setup(() => {throw Error("unexpected");}).proxy(request("/dashboard/workspace/"+mode));
    assert.equal(absent.headers.get("location"), origin+"/login");
    const unverified = await setup(async () => Response.json({user:{role:"student",verificationRequired:true}})).proxy(request("/dashboard/workspace/"+mode,"session"));
    assert.equal(unverified.headers.get("location"), origin+"/verify-email");
  }
});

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

const source = loadSource("lib/session.js") + loadSource("proxy.js");
const origin = "https://tulinkup.example";
const verification = "/dashboard/admin/background-verifications";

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

test("matches dashboard roots, nested routes and the legacy tutor alias", () => {
  const { config } = setup();
  const matches = url => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
  for (const url of ["/dashboard/admin", verification, "/dashboard/admin/future/nested",
    "/dashboard/student/group-classes", "/dashboard/tutor/group-classes/42/edit",
    "/dashboard/group-classes/create"]) {
    assert.equal(matches(url), true, url);
  }
  for (const url of ["/login", "/api/auth/me", "/api/admin/background-verifications", "/dashboard/administrator"]) {
    assert.equal(matches(url), false, url);
  }
});

test("direct dashboard requests use the verified role and fixed same-origin destinations", async () => {
  for (const role of ["admin", "tutor", "student"]) {
    const { proxy } = setup(async (url, options) => {
      assert.equal(url, "https://api.example/api/auth/me");
      assert.equal(options.headers.Authorization, "Bearer opaque-session");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      return Response.json({ success: true, user: { id: 1, role } });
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

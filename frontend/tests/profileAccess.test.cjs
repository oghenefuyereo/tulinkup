"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

require("next/dist/server/node-environment");
const { NextResponse } = require("next/server");
const { renderToStaticMarkup } = require("react-dom/server");

function compiled(file) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    fileName: file.replace(/\.js$/, ".jsx"),
  }).outputText;
}

const sources = {
  page: compiled("app/(platform)/profile/page.js"),
  route: compiled("app/api/profile/route.js"),
  session: compiled("lib/session.js"),
  emailSettings: compiled("components/AccountEmailSettings.js"),
  studentSettings: compiled("components/StudentAccountSettings.js"),
  studentProfile: compiled("components/StudentProfileView.js"),
};

function setup(role, { missing = false, status = 200, emailVerifiedAt = null } = {}) {
  const calls = [];
  const context = {
    NextResponse, Buffer, URL, Response, AbortSignal,
    console,
    process: { env: { API_URL: "https://api.example" } },
    async fetch(url, options) {
      const pathname = new URL(url).pathname;
      assert.equal(options.headers.Authorization, "Bearer test-token");
      calls.push({ pathname, options });
      if (pathname === "/api/auth/me") {
        return Response.json({
          user: { role, full_name: "Example User", phone: "123", email: "example@example.test", session_version: "private-marker", email_verified_at: emailVerifiedAt },
        }, { status });
      }
      if (pathname === "/api/tutors/me/profile") return new Response(null, { status: 404 });
      if (pathname === "/api/profile") return Response.json({ success: true, user: { session_version: "private-marker" } });
      throw new Error("Unexpected URL " + url);
    },
  };

  function load(source) {
    const exports = {};
    vm.runInNewContext(source, {
      ...context, exports,
      require(id) {
        if (id === "react/jsx-runtime") return require(id);
        if (id === "next/server") return { NextResponse };
        if (id === "next/headers") {
          return { cookies: async () => ({ get: () => missing ? undefined : { value: "test-token" } }) };
        }
        if (id === "@/lib/session") return load(sources.session);
        if (id.endsWith("/ProfileForm")) {
          return { ProfileForm: ({ user, accountOnly }) =>
            "Profile form " + user.role + (accountOnly ? " account only " + Object.keys(user).sort().join(",") : "") };
        }
        if (id.endsWith("/SignedOutState")) return { SignedOutState: ({ title }) => title };
        if (id.endsWith("/DashboardShell")) return { DashboardShell: ({ children }) => children };
        if (id.endsWith("/StudentProfileView")) return load(sources.studentProfile);
        if (id.endsWith("/StudentAccountSettings")) return load(sources.studentSettings);
        if (id.endsWith("/AccountEmailSettings")) return load(sources.emailSettings);
        if (id === "react") return require(id);
        if (id === "next/navigation") return { useRouter: () => ({}) };
        if (id === "@/context/AuthContext") return { useAuth: () => ({}) };
        if (id === "./StudentLearningHistory") return { __esModule: true, default: () => null };
        if (id === "./courses/CoursePortfolio") return { __esModule: true, default: () => null };
        if (id === "@/lib/coursesClient") return { COURSES_ENABLED: false };
        if (id === "next/link") return "a";
        if (id.endsWith("/Icons")) return { Icon: () => null };
        if (id.endsWith("/StudentProfileAvatar") || id.endsWith("/StudentProfileForm")) return { __esModule: true, default: () => null };
        if (id.endsWith("/TutorProfileContent")) return { __esModule: true, default: () => "Tutor profile" };
        if (id === "./StudentPresenceSettings") {
          return {
            __esModule: true,
            default: () => null,
            StudentPresenceSettings: () => null
          };
        }

        if (id === "./StudentCommunitySettings") {
          return {
            __esModule: true,
            default: () => null,
            StudentCommunitySettings: () => null
          };
        }

        if (id === "@/components/feed/ProfilePosts") {
          return {
            __esModule: true,
            default: () => null,
            PROFILE_POSTS_ENABLED: false,
            useProfilePostCount: () => ({
              count: null,
              refresh: () => {}
            })
          };
        }

        throw new Error("Unexpected dependency " + id);
      },
    });
    return exports;
  }

  return { calls, page: load(sources.page).default, post: load(sources.route).POST };
}

test("verified roles can open their own profile and only tutors load a tutor profile", async () => {
  for (const [role, expected] of [
    ["admin", "Profile form admin account only fullName,phone,role"],
    ["student", "Account settings"],
    ["tutor", "Tutor profile"],
  ]) {
    const { page, calls } = setup(role);
    const html = renderToStaticMarkup(await page({ searchParams: {} }));
    assert.ok(html.includes(expected), role);
    assert.equal(html.includes("private-marker"), false);
    assert.deepEqual(calls.map(call => call.pathname), role === "tutor"
      ? ["/api/auth/me", "/api/tutors/me/profile"]
      : ["/api/auth/me"]);
  }
});

test("account settings show fresh backend email verification status for all supported roles", async () => {
  for (const role of ["student", "tutor", "admin"]) {
    const searchParams = role === "admin" ? {} : { view: "settings" };
    for (const emailVerifiedAt of [null, "2026-12-06T00:00:00Z"]) {
      const { page, calls } = setup(role, { emailVerifiedAt });
      const html = renderToStaticMarkup(await page({ searchParams }));
      assert.equal(calls[0].options.cache, "no-store");
      assert.match(html, /example@example\.test/);
      assert.match(html, /Read-only/);
      assert.match(html, /Email address changes.*Coming Soon/);
      assert.doesNotMatch(html, /<input|Email changes and verification/);

      if (emailVerifiedAt) {
        assert.match(html, /text-green-800">Email verified/);
        assert.doesNotMatch(html, /href="\/verify-email"/);
      } else {
        assert.match(html, /Email unverified/);
        assert.match(html, /href="\/verify-email"[^>]*>Verify Email<\/a>/);
      }
    }
  }
});

test("missing or rejected sessions cannot open a profile", async () => {
  for (const options of [{ missing: true }, { status: 401 }]) {
    const { page } = setup("admin", options);
    const html = renderToStaticMarkup(await page({ searchParams: {} }));
    assert.equal(html, "Log in to manage your profile");
  }
});

function request(fields, origin = "https://tulinkup.example") {
  return new Request("https://tulinkup.example/api/profile", {
    method: "POST", headers: { origin }, body: new URLSearchParams(fields),
  });
}

const personalFields = { fullName: "Example User", phone: "123" };

test("profile proxy forwards only personal fields on an authorized admin update", async () => {
  const { post, calls } = setup("admin");
  const response = await post(request({ ...personalFields, scope: "account" }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, message: "Profile updated successfully." });
  assert.deepEqual(JSON.parse(calls[1].options.body), { ...personalFields, scope: "account" });
});

test("profile proxy rejects privileged fields and unauthorized admin updates", async () => {
  const account = { ...personalFields, scope: "account" };
  const cases = [
    [{ missing: true }, account, undefined, 401],
    [{ status: 401 }, account, undefined, 401],
    [{}, account, "https://outside.example", 403],
    [{}, personalFields, undefined, 403],
    [{}, { scope: "professional" }, undefined, 403],
    [{}, { ...account, title: "Tutor" }, undefined, 400],
    ...["userId", "role", "account_status", "email_verified_at", "isAdmin"].map(field =>
      [{}, { ...account, [field]: "1" }, undefined, 400]),
  ];

  for (const [options, fields, origin, expected] of cases) {
    const { post, calls } = setup("admin", options);
    const response = await post(request(fields, origin));
    assert.equal(response.status, expected, JSON.stringify(fields));
    assert.equal(calls.some(call => call.pathname === "/api/profile"), false);
  }
});

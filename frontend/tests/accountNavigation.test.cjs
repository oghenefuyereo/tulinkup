"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const files = [
  "components/Header", "components/feed/FeedSidebar", "components/MobileNav",
  "components/DashboardShell", "components/AdminDashboardShell",
  "components/messaging/MessagingWorkspace", "app/(platform)/messages/page",
  "app/api/messages/[...path]/route", "lib/adminNavigation", "lib/platformRoutes", "lib/meetingsClient",
];
const sources = new Map(files.map(file => [
  file,
  ts.transpileModule(readFileSync(path.join(__dirname, "../src", file + ".js"), "utf8"), {
    fileName: file + ".jsx",
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText,
]));

function setup({
  role,
  pathname = "/",
  loading = false,
  verificationRequired = false,
  meetingsEnabled = false,
  savedPostsEnabled = false
} = {}) {
  const user = role
    ? {
        role,
        id: "1",
        fullName: "Example User",
        emailVerified: !verificationRequired,
        verificationRequired
      }
    : null;
  const modules = new Map();
  const calls = [];

  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const exports = {};
    modules.set(file, exports);
    vm.runInNewContext(sources.get(file), {
      exports, URL, AbortSignal, Buffer, Response, console,
      process: { env: { NEXT_PUBLIC_MEETINGS_ENABLED: String(meetingsEnabled), API_URL: "https://backend.example" } },
      fetch: async (url, options) => {
        calls.push({ url: String(url), options });
        return Response.json({ success: false }, { status: 403 });
      },
      require(id) {
        if (id === "react/jsx-runtime") return require(id);
        if (id === "react") {
          return file === "components/Header" ? { ...React, useState: () => [true, () => {}] } : React;
        }
        if (id === "next/link") return ({ href, children }) => React.createElement("a", { href }, children);
        if (id === "next/navigation") return { usePathname: () => pathname };
        if (id === "next/headers") return { cookies: async () => ({ get: () => ({ value: "admin-session" }) }) };
        if (id === "next/server") return { NextResponse: { json: (...args) => Response.json(...args) } };
        if (id === "@/context/AuthContext") return { useAuth: () => ({ user, loading }) };
        if (id === "@/context/UnreadMessagesContext") return { useUnreadMessages: () => ({ unreadCount: 0 }) };
        if (id === "@/context/RealtimeContext") return { useRealtime: () => ({}), useRealtimeEvent() {} };
        if (id === "@/lib/realtimeClient") return { MESSAGING_EVENTS: {} };
        if (id === "@/lib/messagingApi") return {};
        if (id === "@/lib/communitySavedPostsClient") {
          return {
            SAVED_POSTS_ENABLED: savedPostsEnabled
          };
        }
        const target = id.startsWith("@/")
          ? id.slice(2)
          : path.posix.normalize(path.posix.join(path.posix.dirname(file), id));
        if (sources.has(target)) return load(target);
        if (target.endsWith("/ConversationInbox")) return ({ role }) => "Inbox for " + role;
        const placeholder = () => null;
        return { __esModule: true, default: placeholder, Icon: placeholder, Logo: placeholder, UserAvatar: placeholder };
      },
    });
    return exports;
  }

  function render(file, name, props = {}) {
    return renderToStaticMarkup(React.createElement(load(file)[name], props));
  }

  return { load, render, calls };
}

test("shared navigation displays the correct account dashboard and participant Messages links", () => {
  for (const role of ["admin", "student", "tutor"]) {
    for (const pathname of ["/profile", "/dashboard/" + role, "/about"]) {
      const { render } = setup({ role, pathname });
      const header = render("components/Header", "Header");
      assert.ok(header.includes('href="/dashboard/' + role + '"'));
      for (const other of ["admin", "student", "tutor"].filter(other => other !== role)) {
        assert.equal(header.includes('href="/dashboard/' + other), false);
      }
      if (pathname !== "/about") {
        assert.equal(header.includes('href="/messages"'), role !== "admin");
        assert.ok(header.includes('href="/profile"'));
      }
    }

    const { render } = setup({ role });
    const sidebar = render("components/feed/FeedSidebar", "default");
    assert.equal(sidebar.includes('href="/messages"'), role !== "admin");
  }
});

test("administrator dashboard and mobile navigation never select participant links", () => {
  for (const pathname of ["/profile", "/dashboard/admin", "/tutors/example/book"]) {
    const { render } = setup({ role: "admin", pathname });
    for (const html of [
      render("components/DashboardShell", "DashboardShell", { role: "admin", name: "Example User" }),
      render("components/MobileNav", "MobileNav"),
      render("components/MobileNav", "MobileNav", { role: "admin" }),
    ]) {
      assert.match(html, /href="\/dashboard\/admin"/);
      assert.doesNotMatch(html, /href="\/dashboard\/(student|tutor)/);
    }
  }

  for (const role of ["student", "tutor"]) {
    const { render } = setup({ role, pathname: "/dashboard/" + role });
    assert.ok(render("components/Header", "Header").includes('href="/dashboard/' + role + '/group-classes"'));
    assert.match(render("components/MobileNav", "MobileNav"), /grid-cols-5/);
  }

  const { render } = setup({ loading: true, pathname: "/tutors/example/book" });
  assert.doesNotMatch(render("components/MobileNav", "MobileNav"), /href="\/dashboard\/(student|tutor)/);
  assert.doesNotMatch(render("components/feed/FeedSidebar", "default"), /href="\/messages"/);
});

test("direct messaging page mounts the private inbox only for students and tutors", async () => {
  for (const role of ["admin", "student", "tutor", undefined]) {
    const { load } = setup({ role, pathname: "/messages" });
    const page = load("app/(platform)/messages/page").default;
    const html = renderToStaticMarkup(await page({ searchParams: { conversation: "42" } }));
    const expected = { admin: "Messaging unavailable", student: "Inbox for student", tutor: "Inbox for tutor" };
    assert.ok(html.includes(expected[role] ?? "Log in to your messages"));
    if (role === "admin") assert.doesNotMatch(html, /Inbox for |Your messages/);
  }
});

test("the messaging API proxy preserves the Express authorization denial", async () => {
  const { load, calls } = setup({ role: "admin" });
  const { GET } = load("app/api/messages/[...path]/route");
  const response = await GET(new Request("https://tulinkup.example/api/messages/conversations"), {
    params: Promise.resolve({ path: ["conversations"] }),
  });
  assert.equal(response.status, 403);
  assert.equal(calls[0].url, "https://backend.example/api/messages/conversations");
  assert.equal(calls[0].options.headers.Authorization, "Bearer admin-session");
});


test("Saved posts uses the shared platform layout", () => {
  const { load } = setup();
  const {
    isPlatformRoute,
    isPlatformLinkActive
  } = load("lib/platformRoutes");

  assert.equal(isPlatformRoute("/saved-posts"), true);
  assert.equal(isPlatformRoute("/saved-posts/"), true);
  assert.equal(isPlatformRoute("/saved"), true);
  assert.equal(isPlatformRoute("/saved-posts-invalid"), false);
  assert.equal(isPlatformRoute("/tutors/example/book"), false);

  assert.equal(
    isPlatformLinkActive("/saved-posts", "/saved-posts"),
    true
  );

  assert.equal(
    isPlatformLinkActive("/", "/saved-posts"),
    false
  );
});

for (const role of ["student", "tutor"]) {
  test(`Saved posts navigation is available to ${role}`, () => {
    const { render } = setup({
      role,
      pathname: "/saved-posts",
      savedPostsEnabled: true
    });

    const sidebar = render(
      "components/feed/FeedSidebar",
      "default"
    );

    const mobile = render(
      "components/MobileNav",
      "MobileNav"
    );

    assert.match(sidebar, /href="\/saved-posts"/);
    assert.doesNotMatch(mobile, /href="\/saved-posts"/);
    assert.match(render("components/Header", "Header"), /href="\/saved-posts"/);
    assert.match(mobile, /grid-cols-5/);

    assert.match(sidebar, /Saved posts/);

    for (const href of [
      "/",
      "/tutors",
      "/group-classes",
      "/courses",
      "/profile"
    ]) {
      assert.ok(mobile.includes(`href="${href}"`));
    }

    assert.equal(
      (sidebar.match(/>Soon<\/span>/g) || []).length,
      1
    );
  });
}

const savedNavigationDenials = [
  ["administrator", { role: "admin" }],
  ["guest", {}],
  ["unverified student", {
    role: "student",
    verificationRequired: true
  }],
  ["unverified tutor", {
    role: "tutor",
    verificationRequired: true
  }],
  ["loading account", {
    role: "student",
    loading: true
  }],
  ["disabled student feature", {
    role: "student",
    savedPostsEnabled: false
  }],
  ["disabled tutor feature", {
    role: "tutor",
    savedPostsEnabled: false
  }]
];

for (const [label, options] of savedNavigationDenials) {
  test(`Saved posts navigation is hidden for ${label}`, () => {
    const { render } = setup({
      pathname: "/",
      savedPostsEnabled: true,
      ...options
    });

    for (const html of [
      render("components/feed/FeedSidebar", "default"),
      render("components/Header", "Header"),
      render("components/MobileNav", "MobileNav")
    ]) {
      assert.doesNotMatch(html, /href="\/saved-posts"/);
    }
  });
}

test("Account menu links respect role and meeting eligibility", () => {
  for (const role of ["student", "tutor", "admin", undefined]) {
    for (const verificationRequired of [true, false]) {
      const html = setup({ role, verificationRequired, meetingsEnabled: true }).render("components/Header", "Header");
      const participant = role === "student" || role === "tutor";
      assert.equal(html.includes('href="/profile?view=settings"'), participant);
      assert.equal(html.includes('href="/meetings"'), participant && !verificationRequired);
      assert.equal(html.includes("Log out"), Boolean(role));
      assert.equal(html.includes('aria-expanded="true"'), true);
    }
  }
});

test("Mobile menu groups account and exploration links and supports both bottom bars", () => {
  for (const meetingsEnabled of [false, true]) {
    const { render } = setup({ role: "student", meetingsEnabled });
    const header = render("components/Header", "Header");
    const bar = render("components/MobileNav", "MobileNav");
    assert.match(header, /data-member-menu/);
    assert.match(header, />Account<.*>Dashboard<.*>Explore<.*>Campus<.*>Community<.*>Jobs<.*>Log out</s);
    assert.match(bar, /data-bottom-nav/);
    assert.equal(bar.includes('href="/meetings"'), meetingsEnabled);
    assert.equal(bar.includes('href="/courses"'), !meetingsEnabled);
    for (const href of ["/tutors", "/group-classes", "/courses", "/campus", "/community", "/jobs"]) {
      assert.ok(header.includes(`href="${href}"`));
    }
  }
});

test("Profile has a single five-tab mobile bar and no duplicate from DashboardShell", () => {
  for (const role of ["student", "tutor"]) {
    const { render } = setup({ role, pathname: "/profile", meetingsEnabled: true, savedPostsEnabled: true });
    const bar = render("components/MobileNav", "MobileNav");
    assert.equal((bar.match(/<a /g) || []).length, 5);
    assert.match(bar, /Home.*Explore.*Classes.*Meetings.*Profile/s);
    assert.equal(render("components/MobileNav", "MobileNav", { role }), "");
  }
});

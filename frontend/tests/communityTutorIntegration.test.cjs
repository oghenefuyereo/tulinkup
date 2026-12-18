"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const origin = "https://tulinkup.example";
const base = "/api/profile/student/community";

function load(file, options = {}) {
  const source = readFileSync(
    path.join(__dirname, "../src", file),
    "utf8"
  );

  const compiled = ts.transpileModule(source, {
    fileName: file.replace(/\.js$/, ".jsx"),
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true
    }
  }).outputText;

  const exports = {};
  const calls = [];

  vm.runInNewContext(compiled, {
    exports,
    URL,
    URLSearchParams,
    Response,
    Request,
    Buffer,
    AbortSignal,
    AbortController,
    console,

    process: {
      env: { API_URL: "https://backend.example" }
    },

    async fetch(url, config) {
      calls.push({ url: String(url), config });

      return Response.json(
        options.response ?? { success: false },
        { status: options.status ?? 200 }
      );
    },

    require(id) {
      if (id === "react") return React;
      if (id === "react/jsx-runtime") return require(id);

      if (id === "next/server") {
        return {
          NextResponse: {
            json: (...args) => Response.json(...args)
          }
        };
      }

      if (id === "next/headers") {
        return {
          cookies: async () => ({
            get: name =>
              name === "tulinkup_token" && !options.missing
                ? { value: "test-session" }
                : undefined
          })
        };
      }

      if (id === "@/context/AuthContext") {
        return {
          useAuth: () => ({
            user: options.user ?? null,
            loading: options.loading ?? false
          })
        };
      }

      if (id === "next/link") {
        return ({ href, children }) =>
          React.createElement("a", { href }, children);
      }

      if (id === "./CommunityFollowActions") return () => null;

      if (id === "./CommunityMessageButton") {
        return () => React.createElement(
          "button",
          null,
          "COMMUNITY_MESSAGE_CONTROL"
        );
      }

      throw new Error("Unexpected dependency " + id);
    }
  });

  return { exports, calls };
}

function member(role = "tutor", overrides = {}) {
  return {
    userId: "42",
    role,
    displayName: "Example Member",
    privateAccount: true,
    incomingStatus: "none",
    outgoingStatus: "accepted",
    canFollow: false,
    canAccept: false,
    ...overrides
  };
}

function listResponse(students, overrides = {}) {
  return {
    success: true,
    enabled: true,
    students,
    counts: {
      requests: 0,
      sent: 0,
      followers: 1,
      following: 1
    },
    page: 1,
    hasMore: false,
    ...overrides
  };
}

function profileResponse(overrides = {}) {
  return {
    success: true,
    profile: {
      ...member(),
      canViewDetails: false,
      hasAcceptedRelationship: false,
      outgoingStatus: "none",
      affiliations: [],
      details: null,
      counts: null,
      ...overrides
    }
  };
}

const followFile =
  "app/api/profile/student/community/follows/route.js";

const profileFile =
  "app/api/profile/student/community/profiles/[userId]/route.js";

const preferenceFile =
  "app/api/profile/student/community/route.js";

function followRequest() {
  return new Request(
    origin + base + "/follows?kind=following&page=1"
  );
}

function writeRequest(endpoint, method, body, requestOrigin = origin) {
  return new Request(origin + endpoint, {
    method,
    headers: {
      origin: requestOrigin,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

test("follow proxy preserves both participant roles and strips private fields", async () => {
  const { exports, calls } = load(followFile, {
    response: listResponse([
      member("student", {
        userId: "41",
        email: "private@example.invalid"
      }),
      member("tutor", {
        passwordHash: "private-marker"
      })
    ])
  });

  const response = await exports.GET(followRequest());
  assert.equal(response.status, 200);

  const data = await response.json();

  assert.deepEqual(
    data.students.map(item => item.role),
    ["student", "tutor"]
  );

  assert.equal(data.students[0].email, undefined);
  assert.equal(data.students[1].passwordHash, undefined);

  assert.equal(
    calls[0].config.headers.Authorization,
    "Bearer test-session"
  );

  assert.equal(calls[0].config.cache, "no-store");

  assert.match(
    response.headers.get("cache-control"),
    /private, no-store/
  );
});

for (const role of ["admin", "unknown", undefined]) {
  test(`follow proxy rejects unsupported role: ${role}`, async () => {
    const { exports } = load(followFile, {
      response: listResponse([member("tutor", { role })])
    });

    const response = await exports.GET(followRequest());
    assert.equal(response.status, 502);
  });
}

test("follow proxy rejects invalid network counts", async () => {
  for (const value of [-1, 1.5, "12", Number.MAX_SAFE_INTEGER + 1]) {
    const { exports } = load(followFile, {
      response: listResponse([], {
        counts: {
          requests: 0,
          sent: 0,
          followers: value,
          following: 0
        }
      })
    });

    const response = await exports.GET(followRequest());
    assert.equal(response.status, 502);
  }
});

test("follow proxy preserves backend authorization denial", async () => {
  const { exports } = load(followFile, { status: 403 });

  const response = await exports.GET(followRequest());
  assert.equal(response.status, 403);
});

test("follow proxy denies unauthenticated requests", async () => {
  const { exports, calls } = load(followFile, {
    missing: true
  });

  const response = await exports.GET(followRequest());

  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("follow proxy rejects actor identity overrides", async () => {
  const { exports, calls } = load(followFile);

  const response = await exports.POST(
    writeRequest(base + "/follows", "POST", {
      otherUserId: "42",
      action: "request",
      actorId: "999"
    })
  );

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("follow proxy forwards valid follow actions securely", async () => {
  const actions = {
    request: "pending",
    accept: "accepted",
    decline: "declined",
    cancel: "cancelled",
    unfollow: "unfollowed",
    remove_follower: "unfollowed"
  };

  for (const [action, status] of Object.entries(actions)) {
    const { exports, calls } = load(followFile, {
      response: {
        success: true,
        enabled: true,
        relationship: {
          followerId: "1",
          followedId: "42",
          status
        }
      }
    });

    const body = { otherUserId: "42", action };

    const response = await exports.POST(
      writeRequest(base + "/follows", "POST", body)
    );

    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(calls[0].config.body), body);
  }
});

test("follow proxy rejects foreign-origin mutations", async () => {
  const { exports, calls } = load(followFile);

  const response = await exports.POST(
    writeRequest(base + "/follows", "POST", {
      otherUserId: "42",
      action: "request"
    }, "https://outside.example")
  );

  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

async function getProfile(options) {
  const { exports } = load(profileFile, options);

  return exports.GET(
    new Request(origin + base + "/profiles/42"),
    { params: Promise.resolve({ userId: "42" }) }
  );
}

test("private tutor profile hides biography and network counts", async () => {
  const response = await getProfile({
    response: profileResponse()
  });

  assert.equal(response.status, 200);

  const { profile } = await response.json();

  assert.equal(profile.role, "tutor");
  assert.equal(profile.details, null);
  assert.equal(profile.counts, null);
});

test("accepted follow permits authorized private tutor details", async () => {
  const response = await getProfile({
    response: profileResponse({
      outgoingStatus: "accepted",
      hasAcceptedRelationship: true,
      canViewDetails: true,
      details: {
        biography: "Example tutor biography",
        learningInterests: "",
        email: "private@example.invalid"
      },
      counts: { followers: 2, following: 3 }
    })
  });

  assert.equal(response.status, 200);

  const { profile } = await response.json();

  assert.equal(profile.details.biography, "Example tutor biography");
  assert.equal(profile.details.email, undefined);
  assert.equal(profile.counts.followers, 2);
});

test("private profile rejects unauthorized biography exposure", async () => {
  const response = await getProfile({
    response: profileResponse({
      details: {
        biography: "private-marker",
        learningInterests: ""
      }
    })
  });

  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /private-marker/);
});

test("incoming follow alone cannot unlock private tutor details", async () => {
  const response = await getProfile({
    response: profileResponse({
      incomingStatus: "accepted",
      hasAcceptedRelationship: true,
      canViewDetails: true,
      details: {
        biography: "private-marker",
        learningInterests: ""
      },
      counts: { followers: 1, following: 0 }
    })
  });

  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /private-marker/);
});

test("profile proxy rejects administrator profiles", async () => {
  const response = await getProfile({
    response: profileResponse({ role: "admin" })
  });

  assert.equal(response.status, 502);
});

test("student profile compatibility is preserved", async () => {
  const response = await getProfile({
    response: profileResponse({ role: "student" })
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).profile.role, "student");
});

test("profile proxy preserves blocked or unavailable profile response", async () => {
  const response = await getProfile({ status: 404 });
  assert.equal(response.status, 404);
});

const preferences = {
  discoverable: true,
  privateAccount: true,
  shareAffiliations: false
};

test("privacy proxy forwards authorized preferences without caching", async () => {
  const { exports, calls } = load(preferenceFile, {
    response: {
      success: true,
      enabled: true,
      preferences
    }
  });

  const response = await exports.PUT(
    writeRequest(base, "PUT", preferences)
  );

  assert.equal(response.status, 200);

  assert.deepEqual(
    JSON.parse(calls[0].config.body),
    preferences
  );

  assert.equal(calls[0].config.cache, "no-store");
});

test("privacy proxy rejects privileged fields", async () => {
  const { exports, calls } = load(preferenceFile);

  const response = await exports.PUT(
    writeRequest(base, "PUT", {
      ...preferences,
      role: "admin"
    })
  );

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

function renderActions(userRole, targetRole, overrides = {}, loading = false) {
  const { exports } = load(
    "components/community/CommunityFollowActions.js",
    {
      user: { id: "1", role: userRole },
      loading
    }
  );

  return renderToStaticMarkup(
    React.createElement(exports.default, {
      student: member(targetRole, overrides)
    })
  );
}

for (const role of ["student", "tutor"]) {
  test(`${role} same-role accepted follow exposes messaging control`, () => {
    assert.match(
      renderActions(role, role),
      /COMMUNITY_MESSAGE_CONTROL/
    );
  });

  test(`${role} pending follow does not expose messaging control`, () => {
    assert.doesNotMatch(
      renderActions(role, role, {
        outgoingStatus: "pending"
      }),
      /COMMUNITY_MESSAGE_CONTROL/
    );
  });
}

test("cross-role following does not expose community messaging", () => {
  for (const [actor, target] of [
    ["student", "tutor"],
    ["tutor", "student"]
  ]) {
    assert.doesNotMatch(
      renderActions(actor, target),
      /COMMUNITY_MESSAGE_CONTROL/
    );
  }
});

test("incoming accepted same-role follow exposes messaging control", () => {
  assert.match(
    renderActions("tutor", "tutor", {
      incomingStatus: "accepted",
      outgoingStatus: "none"
    }),
    /COMMUNITY_MESSAGE_CONTROL/
  );
});

test("administrator cannot access community messaging control", () => {
  assert.doesNotMatch(
    renderActions("admin", "tutor"),
    /COMMUNITY_MESSAGE_CONTROL/
  );
});

test("self messaging control is hidden", () => {
  assert.doesNotMatch(
    renderActions("tutor", "tutor", { userId: "1" }),
    /COMMUNITY_MESSAGE_CONTROL/
  );
});

test("loading account state hides messaging control", () => {
  assert.doesNotMatch(
    renderActions("tutor", "tutor", {}, true),
    /COMMUNITY_MESSAGE_CONTROL/
  );
});

function renderCounts(user, loading = false, completedSessionCount = null) {
  const { exports } = load(
    "components/community/CommunityNetworkCounts.js",
    { user, loading }
  );

  return renderToStaticMarkup(
    React.createElement(exports.default, { completedSessionCount })
  );
}

test("tutor owner network statistics expose correct navigation", () => {
  const html = renderCounts({ id: "1", role: "tutor" });

  assert.match(html, /kind=followers/);
  assert.match(html, /kind=following/);
  assert.match(html, /Completed sessions/);
  assert.match(html, /—/);
});

test("network statistics remain hidden for unauthorized accounts", () => {
  assert.equal(renderCounts({ id: "1", role: "admin" }), "");
  assert.equal(renderCounts(null), "");
  assert.equal(renderCounts({ role: "tutor" }), "");
  assert.equal(
    renderCounts({ id: "1", role: "tutor" }, true),
    ""
  );
});

test("network counts use account-specific component identity", () => {
  for (const user of [
    { id: "1", role: "student" },
    { id: "1", role: "tutor" },
    { id: "2", role: "tutor" }
  ]) {
    const { exports } = load(
      "components/community/CommunityNetworkCounts.js",
      { user }
    );

    const element = exports.default();

    assert.equal(element.key, `${user.role}:${user.id}`);
  }
});


test("tutor session statistic preserves zero and real counts on owner and public profiles", () => {
  const { exports } = load("components/community/TutorCommunityProfile.js");
  for (const count of [0, 12, null, -1, "12"]) {
    const expected = Number.isSafeInteger(count) && count >= 0 ? count : "—";
    for (const html of [
      renderCounts({ id: "1", role: "tutor" }, false, count),
      renderToStaticMarkup(React.createElement(exports.default, { userId: "1", completedSessionCount: count }))
    ]) {
      assert.match(html, new RegExp('font-extrabold">' + expected + '</p><p[^>]*>Sessions</p>'));
    }
  }
});

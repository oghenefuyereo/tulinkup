"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function setup({
  role = "tutor",
  viewerId = "10",
  loading = false,
  verificationRequired = false,
  enabled = true,
  signedOut = false,
  count = 7,
} = {}) {
  const listeners = new Map();
  const events = [];
  const effects = [];
  const countCalls = [];

  let refreshCalls = 0;

  const refresh = () => {
    refreshCalls++;
  };

  const user = signedOut ? null : {
    id: viewerId,
    role,
    verificationRequired,
    emailVerified: !verificationRequired,
  };

  function MockProfilePosts() {
    return null;
  }

  class MockCustomEvent {
    constructor(type, options) {
      this.type = type;
      this.detail = options.detail;
    }
  }

  const window = {
    addEventListener(name, handler) {
      listeners.set(name, handler);
    },

    removeEventListener(name, handler) {
      if (listeners.get(name) === handler) {
        listeners.delete(name);
      }
    },

    dispatchEvent(event) {
      events.push(event);
      listeners.get(event.type)?.(event);
    },
  };

  function load(filename) {
    const source = readFileSync(
      join(__dirname, "../src/components/feed", filename),
      "utf8"
    );

    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: filename.replace(/\.js$/, ".jsx"),
    }).outputText;

    const exports = {};

    vm.runInNewContext(compiled, {
      exports,
      window,
      CustomEvent: MockCustomEvent,

      require(id) {
        if (id === "react/jsx-runtime") {
          return require(id);
        }

        if (id === "react") {
          return {
            useEffect(callback) {
              effects.push(callback());
            },
          };
        }

        if (id === "@/context/AuthContext") {
          return {
            useAuth: () => ({ user, loading }),
          };
        }

        if (id === "./ProfilePosts") {
          return {
            __esModule: true,
            default: MockProfilePosts,
            PROFILE_POSTS_ENABLED: enabled,

            useProfilePostCount(authorId, active) {
              countCalls.push({ authorId, active });
              return { count, refresh };
            },
          };
        }

        throw new Error("Unexpected dependency: " + id);
      },
    });

    return exports.default;
  }

  return {
    posts: load("TutorProfilePosts.js"),
    statistic: load("TutorProfilePostCount.js"),
    MockProfilePosts,
    listeners,
    events,
    effects,
    countCalls,
    window,
    refreshCalls: () => refreshCalls,
  };
}

test("tutor owner can access profile composer", () => {
  const s = setup();

  const result = s.posts({
    authorId: "10",
    owner: true,
  });

  assert.equal(result.type, s.MockProfilePosts);
  assert.equal(result.props.owner, true);
  assert.equal(result.props.authorId, "10");
});

for (const role of ["student", "tutor"]) {
  test(`${role} can view another tutor's posts`, () => {
    const s = setup({ role });

    const result = s.posts({
      authorId: "20",
      owner: false,
    });

    assert.equal(result.type, s.MockProfilePosts);
    assert.equal(result.props.owner, false);
    assert.equal(result.props.authorId, "20");
  });
}

test("student cannot impersonate tutor owner", () => {
  const s = setup({ role: "student" });

  const result = s.posts({
    authorId: "10",
    owner: true,
  });

  assert.notEqual(result.type, s.MockProfilePosts);
});

test("tutor cannot impersonate another tutor", () => {
  const s = setup();

  const result = s.posts({
    authorId: "20",
    owner: true,
  });

  assert.notEqual(result.type, s.MockProfilePosts);
});

const deniedAccounts = [
  ["administrator", { role: "admin" }],
  ["unsupported role", { role: "unknown" }],
  ["unverified tutor", { verificationRequired: true }],
  ["unverified student", {
    role: "student",
    verificationRequired: true,
  }],
  ["signed-out visitor", { signedOut: true }],
  ["loading account", { loading: true }],
  ["disabled feature", { enabled: false }],
  ["invalid viewer ID", { viewerId: "0" }],
];

for (const [name, options] of deniedAccounts) {
  test(`${name} cannot mount profile posts`, () => {
    const s = setup(options);

    const result = s.posts({
      authorId: "20",
    });

    assert.notEqual(result.type, s.MockProfilePosts);
  });

  test(`${name} cannot request profile post count`, () => {
    const s = setup(options);

    const result = s.statistic({
      authorId: "20",
    });

    assert.equal(result.type.name, "Statistic");
    assert.equal(s.countCalls.length, 0);
  });
}

for (const authorId of [
  "",
  "0",
  "-1",
  "01",
  "abc",
  "9223372036854775808",
]) {
  test(`invalid author ID rejected: ${authorId}`, () => {
    const s = setup();

    const posts = s.posts({ authorId });
    const count = s.statistic({ authorId });

    assert.notEqual(posts.type, s.MockProfilePosts);
    assert.equal(count.type.name, "Statistic");
    assert.equal(s.countCalls.length, 0);
  });
}

test("profile posts preserve bigint author precision", () => {
  const s = setup();

  const authorId = "9223372036854775807";

  const result = s.posts({ authorId });

  assert.equal(result.type, s.MockProfilePosts);
  assert.equal(result.props.authorId, authorId);
});

test("profile posts use account-specific identity", () => {
  const first = setup({ viewerId: "10" });
  const second = setup({ viewerId: "11" });

  assert.notEqual(
    first.posts({ authorId: "20" }).key,
    second.posts({ authorId: "20" }).key
  );
});

test("profile counts use account-specific identity", () => {
  const first = setup({ viewerId: "10" });
  const second = setup({ viewerId: "11" });

  assert.notEqual(
    first.statistic({ authorId: "20" }).key,
    second.statistic({ authorId: "20" }).key
  );
});

test("mismatched owner cannot request post count", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "20",
    owner: true,
  });

  assert.equal(result.type.name, "Statistic");
  assert.equal(s.countCalls.length, 0);
});

test("authorized post count uses correct author ID", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "20",
  });

  const statistic = result.type(result.props);

  assert.equal(statistic.props.count, 7);
  assert.equal(s.countCalls.length, 1);
  assert.equal(s.countCalls[0].authorId, "20");
  assert.equal(s.countCalls[0].active, true);
});

test("zero post count remains a valid count", () => {
  const s = setup({ count: 0 });

  const result = s.statistic({
    authorId: "20",
  });

  const statistic = result.type(result.props);

  assert.equal(statistic.props.count, 0);
});

test("post change emits account-specific refresh event", () => {
  const s = setup();

  const result = s.posts({
    authorId: "10",
    owner: true,
  });

  result.props.onChanged();

  assert.equal(s.events.length, 1);
  assert.equal(
    s.events[0].type,
    "tulinkup:profile-posts-changed"
  );
  assert.equal(s.events[0].detail.authorId, "10");
  assert.equal(s.events[0].detail.viewerId, "10");
});

test("matching post event refreshes profile count", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "10",
    owner: true,
  });

  result.type(result.props);

  const posts = s.posts({
    authorId: "10",
    owner: true,
  });

  posts.props.onChanged();

  assert.equal(s.refreshCalls(), 1);
});

test("unrelated account events cannot refresh count", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "20",
  });

  result.type(result.props);

  for (const detail of [
    { authorId: "21", viewerId: "10" },
    { authorId: "20", viewerId: "11" },
    undefined,
  ]) {
    s.window.dispatchEvent({
      type: "tulinkup:profile-posts-changed",
      detail,
    });
  }

  assert.equal(s.refreshCalls(), 0);
});

test("window focus refreshes authorized count", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "20",
  });

  result.type(result.props);

  s.window.dispatchEvent({ type: "focus" });

  assert.equal(s.refreshCalls(), 1);
});

test("post count listeners are removed on cleanup", () => {
  const s = setup();

  const result = s.statistic({
    authorId: "20",
  });

  result.type(result.props);

  assert.equal(s.listeners.size, 2);

  for (const cleanup of s.effects) {
    cleanup?.();
  }

  assert.equal(s.listeners.size, 0);
});

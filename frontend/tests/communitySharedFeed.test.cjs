"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");

function load(file, options = {}) {
  const source = readFileSync(
    join(__dirname, "../src", file),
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
  const stateChanges = [];
  const countCalls = [];

  function Composer() { return null; }
  function Feed() { return null; }
  function ProfilePosts() { return null; }
  function Placeholder() { return null; }

  vm.runInNewContext(compiled, {
    exports,
    URL,
    URLSearchParams,
    Request,
    Response,
    AbortSignal,
    AbortController,

    process: {
      env: {
        API_URL: "https://backend.example",
        NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED: "true",
        NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED: "true",
        NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED: "true",
        NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED: "true",
        ...options.env
      }
    },

    async fetch(url, config) {
      calls.push({ url: String(url), config });

      if (options.networkError) {
        throw new Error("private network error");
      }

      return Response.json(
        options.response ?? { success: true, count: 7 },
        { status: options.status ?? 200 }
      );
    },

    require(id) {
      if (id === "react/jsx-runtime") {
        return require(id);
      }

      if (id === "react") {
        return {
          ...React,

          useState(initial) {
            const value =
              typeof initial === "string" &&
              initial === "For you"
                ? options.filter ?? initial
                : initial;

            return [
              value,
              next => stateChanges.push(
                typeof next === "function"
                  ? next(value)
                  : next
              )
            ];
          },

          useEffect() {}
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

      if (id === "./CommunityPosts") {
        return {
          CommunityPostComposer: Composer,
          CommunityPostFeed: Feed
        };
      }

      if (id === "@/components/UserAvatar") {
        return { UserAvatar: Placeholder };
      }

      if (id === "../Icons") {
        return { Icon: Placeholder };
      }

      if (id === "./RepostFeed") return Placeholder;

      if (id === "next/link" ||
          id === "./CommunityFollowActions") {
        return Placeholder;
      }

      if (id === "@/components/feed/ProfilePosts") {
        return {
          __esModule: true,
          default: ProfilePosts,
          PROFILE_POSTS_ENABLED: true,

          useProfilePostCount(authorId, enabled) {
            countCalls.push({ authorId, enabled });
            return { count: null, refresh() {} };
          }
        };
      }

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
              name === "tulinkup_token" &&
              !options.missing
                ? { value: "test-session" }
                : undefined
          })
        };
      }

      throw new Error("Unexpected dependency: " + id);
    }
  });

  return {
    exports,
    calls,
    stateChanges,
    countCalls,
    Composer,
    Feed,
    ProfilePosts
  };
}

function findElements(node, predicate, results = []) {
  if (Array.isArray(node)) {
    for (const child of node) {
      findElements(child, predicate, results);
    }
    return results;
  }

  if (!React.isValidElement(node)) return results;

  if (predicate(node)) results.push(node);

  findElements(node.props.children, predicate, results);

  return results;
}

function account(role = "tutor", id = "10") {
  return {
    id,
    role,
    emailVerified: true,
    verificationRequired: false
  };
}

function learningFeed(options = {}) {
  const s = load(
    "components/feed/LearningFeed.js",
    options
  );

  const tree = s.exports.LearningFeed();

  return {
    ...s,
    tree,
    composers: findElements(
      tree, node => node.type === s.Composer
    ),
    feeds: findElements(
      tree, node => node.type === s.Feed
    )
  };
}

for (const role of ["student", "tutor"]) {
  test(`${role} can access shared Learning Feed`, () => {
    const s = learningFeed({ user: account(role) });

    assert.equal(s.composers.length, 1);
    assert.equal(s.feeds.length, 1);
    assert.equal(s.composers[0].key, `${role}:10`);
    assert.equal(s.feeds[0].key, `${role}:10:For you`);

    assert.equal(
      s.composers[0].props.educationalEnabled,
      true
    );

    assert.equal(
      s.composers[0].props.videoEnabled,
      true
    );
  });
}

for (const [name, options] of [
  ["administrator", { user: account("admin") }],
  ["unsupported role", { user: account("unknown") }],
  ["guest", { user: null }],
  ["loading account", {
    user: account(),
    loading: true
  }],
  ["unverified tutor", {
    user: {
      ...account(),
      verificationRequired: true,
      emailVerified: false
    }
  }],
  ["unverified student", {
    user: {
      ...account("student"),
      verificationRequired: true,
      emailVerified: false
    }
  }],
  ["missing account ID", {
    user: { role: "tutor" }
  }],
  ["disabled posts", {
    user: account(),
    env: {
      NEXT_PUBLIC_COMMUNITY_POSTS_ENABLED: "false"
    }
  }]
]) {
  test(`${name} cannot mount composer or feed`, () => {
    const s = learningFeed(options);

    assert.equal(s.composers.length, 0);
    assert.equal(s.feeds.length, 0);
  });
}

for (const [filter, type] of [
  ["For you", null],
  ["Posts", "text"],
  ["Questions", "question"],
  ["Resources", "resource"],
  ["Videos", "video"]
]) {
  test(`tutor feed supports ${filter} filter`, () => {
    const s = learningFeed({
      user: account(),
      filter
    });

    assert.equal(s.feeds.length, 1);
    assert.equal(s.feeds[0].props.postType, type);
  });
}

test("disabled educational features hide question and resource filters", () => {
  const s = learningFeed({
    user: account(),
    env: {
      NEXT_PUBLIC_COMMUNITY_EDUCATIONAL_CONTENT_ENABLED:
        "false"
    }
  });

  assert.equal(
    s.composers[0].props.educationalEnabled,
    false
  );

  assert.equal(
    s.composers[0].props.videoEnabled,
    false
  );

  const buttons = findElements(
    s.tree, node => node.type === "button"
  );

  assert.equal(
    buttons.some(node =>
      ["Questions", "Resources"].includes(
        node.props.children
      )
    ),
    false
  );
});

test("disabled video feature cannot mount video feed", () => {
  const s = learningFeed({
    user: account(),
    filter: "Videos",
    env: {
      NEXT_PUBLIC_COMMUNITY_VIDEOS_ENABLED: "false"
    }
  });

  assert.equal(s.composers[0].props.videoEnabled, false);
  assert.equal(s.feeds.length, 0);
});

test("disabled interactions disable educational and video posting", () => {
  const s = learningFeed({
    user: account(),
    env: {
      NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED: "false"
    }
  });

  assert.equal(
    s.composers[0].props.educationalEnabled,
    false
  );

  assert.equal(
    s.composers[0].props.videoEnabled,
    false
  );
});

test("account switching isolates composer and feed identities", () => {
  const first = learningFeed({
    user: account("tutor", "10")
  });

  const second = learningFeed({
    user: account("tutor", "11")
  });

  const third = learningFeed({
    user: account("student", "10")
  });

  for (const other of [second, third]) {
    assert.notEqual(
      first.composers[0].key,
      other.composers[0].key
    );

    assert.notEqual(
      first.feeds[0].key,
      other.feeds[0].key
    );
  }
});

for (const [type, filter] of [
  ["text", "Posts"],
  ["question", "Questions"],
  ["resource", "Resources"],
  ["video", "Videos"]
]) {
  test(`new ${type} refreshes feed and selects filter`, () => {
    const s = learningFeed({ user: account() });

    s.composers[0].props.onCreated(type);

    assert.equal(s.stateChanges[0], 1);
    assert.equal(s.stateChanges[1], filter);
  });
}

const countFile =
  "app/api/community/posts/count/route.js";

function countRequest(query = "authorId=42") {
  return new Request(
    "https://tulinkup.example/api/community/posts/count?" +
    query
  );
}

test("post count proxy denies missing authentication", async () => {
  const s = load(countFile, { missing: true });

  const response = await s.exports.GET(countRequest());

  assert.equal(response.status, 401);
  assert.equal(s.calls.length, 0);
});

for (const query of [
  "",
  "authorId=0",
  "authorId=-1",
  "authorId=01",
  "authorId=abc",
  "authorId=9223372036854775808",
  "authorId=42&authorId=43",
  "authorId=42&actorId=999",
  "authorId=42&role=admin"
]) {
  test(`post count rejects invalid query: ${query}`, async () => {
    const s = load(countFile);

    const response = await s.exports.GET(
      countRequest(query)
    );

    assert.equal(response.status, 400);
    assert.equal(s.calls.length, 0);
  });
}

test("post count forwards authenticated request securely", async () => {
  const s = load(countFile, {
    response: {
      success: true,
      count: 7,
      email: "private@example.invalid",
      privateMarker: "hidden"
    }
  });

  const response = await s.exports.GET(
    countRequest("authorId=9223372036854775807")
  );

  assert.equal(response.status, 200);

  assert.deepEqual(await response.json(), {
    success: true,
    count: 7
  });

  assert.equal(s.calls.length, 1);

  assert.equal(
    s.calls[0].url,
    "https://backend.example/api/community/posts/count" +
    "?authorId=9223372036854775807"
  );

  assert.equal(
    s.calls[0].config.headers.Authorization,
    "Bearer test-session"
  );

  assert.equal(s.calls[0].config.cache, "no-store");
  assert.equal(s.calls[0].config.redirect, "error");

  assert.equal(
    response.headers.get("cache-control"),
    "private, no-store"
  );

  assert.equal(response.headers.get("vary"), "Cookie");
});

for (const status of [401, 403, 404, 429]) {
  test(`post count preserves backend status ${status}`, async () => {
    const s = load(countFile, {
      status,
      response: {
        success: false,
        error: "private-marker"
      }
    });

    const response = await s.exports.GET(countRequest());

    assert.equal(response.status, status);

    assert.deepEqual(await response.json(), {
      success: false
    });
  });
}

for (const count of [
  -1,
  1.5,
  "7",
  null,
  Number.MAX_SAFE_INTEGER + 1
]) {
  test(`post count rejects malformed count: ${count}`, async () => {
    const s = load(countFile, {
      response: { success: true, count }
    });

    const response = await s.exports.GET(countRequest());

    assert.equal(response.status, 502);
  });
}

test("post count preserves a legitimate zero", async () => {
  const s = load(countFile, {
    response: { success: true, count: 0 }
  });

  const response = await s.exports.GET(countRequest());

  assert.equal(response.status, 200);

  assert.deepEqual(await response.json(), {
    success: true,
    count: 0
  });
});

test("post count network failure hides internal details", async () => {
  const s = load(countFile, { networkError: true });

  const response = await s.exports.GET(countRequest());

  assert.equal(response.status, 503);

  assert.deepEqual(await response.json(), {
    success: false
  });
});

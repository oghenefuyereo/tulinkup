"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(
  "src/app/api/tutor-verifications/[[...path]]/route.js",
  "utf8"
);

// Load the actual proxy with isolated framework dependencies.
function createProxy(options = {}) {
  const calls = [];

  const context = vm.createContext({
    URL,
    Request,
    Response,
    AbortSignal,
    setTimeout,
    clearTimeout,
    console: { error() {} },

    process: {
      env: {
        APP_ORIGIN: "https://tulinkup.example",
        API_URL: "https://backend.example",
      },
    },

    NextResponse: {
      json(data, settings) {
        return Response.json(data, settings);
      },
    },

    cookies: async () => ({
      get(name) {
        assert.equal(name, "tulinkup_token");

        return options.authenticated === false
          ? undefined
          : { value: "synthetic-token" };
      },
    }),

    fetch: async (url, settings) => {
      calls.push({
        url: String(url),
        settings,
      });

      if (options.networkFailure) {
        throw new Error("PRIVATE_NETWORK_ERROR");
      }

      return Response.json(
        options.response || { success: true },
        { status: options.status || 200 }
      );
    },
  });

  const executable = source
    .replace(/^import .*;\s*$/gm, "")
    .replace(/\bexport\s+/g, "");

  vm.runInContext(
    executable + "\nglobalThis.handlers = { GET, POST };",
    context
  );

  return {
    calls,

    async request(path = [], settings = {}) {
      const method = settings.method || "GET";

      const request = new Request(
        "https://tulinkup.example/api/tutor-verifications" +
        (path.length ? "/" + path.join("/") : "") +
        (settings.query || ""),
        {
          method,
          headers: settings.headers || {},
          body: settings.body,
        }
      );

      const response = await context.handlers[method](
        request,
        { params: Promise.resolve({ path }) }
      );

      return {
        status: response.status,
        headers: response.headers,
        body: await response.json(),
      };
    },
  };
}

const trustedHeaders = {
  origin: "https://tulinkup.example",
  "sec-fetch-site": "same-origin",
};

test("Rejects unauthenticated history requests", async () => {
  const proxy = createProxy({ authenticated: false });

  assert.equal((await proxy.request()).status, 401);
  assert.equal(proxy.calls.length, 0);
});

test("Forwards authenticated history securely", async () => {
  const proxy = createProxy();

  const result = await proxy.request();

  assert.equal(result.status, 200);
  assert.equal(proxy.calls.length, 1);

  const call = proxy.calls[0];

  assert.equal(
    call.url,
    "https://backend.example/api/tutor-verifications"
  );

  assert.equal(
    call.settings.headers.Authorization,
    "Bearer synthetic-token"
  );

  assert.equal(call.settings.cache, "no-store");
  assert.equal(call.settings.redirect, "error");
});

test("Forwards valid verification ID", async () => {
  const proxy = createProxy();

  assert.equal((await proxy.request(["101"])).status, 200);

  assert.ok(proxy.calls[0].url.endsWith("/101"));
});

for (const path of [
  ["admin"],
  ["0"],
  ["-1"],
  ["9223372036854775808"],
  ["101", "documents"],
]) {
  test(`Rejects unsupported path ${path.join("/")}`, async () => {
    const proxy = createProxy();

    assert.equal((await proxy.request(path)).status, 404);
    assert.equal(proxy.calls.length, 0);
  });
}

test("Rejects GET on identity start", async () => {
  const proxy = createProxy();

  const result = await proxy.request(["identity", "start"]);

  assert.equal(result.status, 405);
  assert.equal(proxy.calls.length, 0);
});

test("Rejects unexpected query parameters", async () => {
  const proxy = createProxy();

  const result = await proxy.request([], {
    query: "?environment=live",
  });

  assert.equal(result.status, 400);
  assert.equal(proxy.calls.length, 0);
});

for (const headers of [
  {},
  { origin: "https://untrusted.example" },
  {
    origin: "https://tulinkup.example",
    "sec-fetch-site": "cross-site",
  },
]) {
  test(`Rejects untrusted origin ${JSON.stringify(headers)}`, async () => {
    const proxy = createProxy();

    const result = await proxy.request(
      ["identity", "start"],
      { method: "POST", headers }
    );

    assert.equal(result.status, 403);
    assert.equal(proxy.calls.length, 0);
  });
}

test("Rejects client-supplied verification data", async () => {
  const proxy = createProxy();

  const result = await proxy.request(
    ["identity", "start"],
    {
      method: "POST",
      headers: trustedHeaders,
      body: JSON.stringify({ environment: "live" }),
    }
  );

  assert.equal(result.status, 400);
  assert.equal(proxy.calls.length, 0);
});

test("Rejects unauthenticated verification start", async () => {
  const proxy = createProxy({ authenticated: false });

  const result = await proxy.request(
    ["identity", "start"],
    { method: "POST", headers: trustedHeaders }
  );

  assert.equal(result.status, 401);
  assert.equal(proxy.calls.length, 0);
});

test("Forwards valid bodyless verification start", async () => {
  const proxy = createProxy({
    status: 201,
    response: {
      success: true,
      created: true,
      environment: "test",
      verificationUrl:
        "https://verify.didit.me/session/synthetic",
    },
  });

  const result = await proxy.request(
    ["identity", "start"],
    { method: "POST", headers: trustedHeaders }
  );

  assert.equal(result.status, 201);
  assert.equal(result.body.created, true);
  assert.equal(proxy.calls.length, 1);
  assert.equal(proxy.calls[0].settings.method, "POST");
  assert.equal(proxy.calls[0].settings.body, undefined);
});

test("Preserves safe reconciliation error code", async () => {
  const proxy = createProxy({
    status: 503,
    response: {
      success: false,
      code: "VERIFICATION_RECONCILIATION_REQUIRED",
      message: "PRIVATE_PROVIDER_ERROR",
    },
  });

  const result = await proxy.request();

  assert.equal(result.status, 503);

  assert.equal(
    result.body.code,
    "VERIFICATION_RECONCILIATION_REQUIRED"
  );

  assert.equal(
    JSON.stringify(result.body).includes("PRIVATE_"),
    false
  );
});

test("Removes unrecognized backend error codes", async () => {
  const proxy = createProxy({
    status: 500,
    response: {
      success: false,
      code: "PRIVATE_DATABASE_ERROR",
    },
  });

  const result = await proxy.request();

  assert.equal(result.status, 502);
  assert.equal(result.body.code, undefined);
});

test("Handles network failure without leaking details", async () => {
  const proxy = createProxy({ networkFailure: true });

  const result = await proxy.request();

  assert.equal(result.status, 502);

  assert.equal(
    JSON.stringify(result.body).includes("PRIVATE_"),
    false
  );

  assert.equal(proxy.calls.length, 1);
});

test("Rejects invalid successful backend response", async () => {
  const proxy = createProxy({
    response: { unexpected: true },
  });

  assert.equal((await proxy.request()).status, 502);
});

test("Applies privacy response headers", async () => {
  const proxy = createProxy();
  const result = await proxy.request();

  assert.equal(
    result.headers.get("cache-control"),
    "private, no-store"
  );

  assert.equal(
    result.headers.get("x-content-type-options"),
    "nosniff"
  );

  assert.equal(
    result.headers.get("referrer-policy"),
    "no-referrer"
  );
});


test("Forwards bodyless manual background verification sandbox requests", async () => {
  const proxy = createProxy();
  const result = await proxy.request(["background", "manual", "start"], {
    method: "POST",
    headers: trustedHeaders
  });

  assert.equal(result.status, 200);
  assert.equal(proxy.calls.length, 1);
  assert.ok(proxy.calls[0].url.endsWith("background/manual/start"));
  assert.equal(proxy.calls[0].settings.body, undefined);
});

test("Rejects client data for manual background verification requests", async () => {
  const proxy = createProxy();
  const result = await proxy.request(["background", "manual", "start"], {
    method: "POST",
    headers: trustedHeaders,
    body: JSON.stringify({ environment: "live" })
  });

  assert.equal(result.status, 400);
  assert.equal(proxy.calls.length, 0);
});

test("forwards dedicated owned background status with the authenticated bearer and no cache", async () => {
  const response = { success: true, environment: "test", verification: null, verifications: [] };
  const proxy = createProxy({ response });
  const result = await proxy.request(["background"]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, response);
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal(proxy.calls[0].url, "https://backend.example/api/tutor-verifications/background");
  assert.equal(proxy.calls[0].settings.headers.Authorization, "Bearer synthetic-token");
  assert.equal(proxy.calls[0].settings.cache, "no-store");
  const refused = await proxy.request(["background"], { query: "?tutorUserId=13" });
  assert.equal(refused.status, 400);
  assert.equal(proxy.calls.length, 1);
});

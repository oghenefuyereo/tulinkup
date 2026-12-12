"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

function load(file, imports = {}, globals = {}) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    require: id => Object.hasOwn(imports, id) ? imports[id] : require(id), exports, ...globals,
  });
  return exports;
}

const helpers = load("lib/backgroundVerification.js");
const pending = { id: "8", status: "pending", provider: "manual", environment: "test", verification_type: "background" };
const reviewed = { ...pending, status: "under_review" };

test("only an explicit empty successful status can establish that background verification has not started", () => {
  const envelope = { success: true, environment: "test", verification: null, verifications: [] };
  assert.equal(helpers.isTutorBackgroundStatus(envelope), true);
  assert.equal(helpers.isTutorBackgroundStatus({ ...envelope, success: false }), false);
  assert.equal(helpers.isTutorBackgroundStatus({ ...envelope, verifications: [pending] }), false);
  assert.equal(helpers.isTutorBackgroundStatus({ ...envelope, verification: pending, verifications: [pending] }), true);
  assert.equal(helpers.isTutorBackgroundStatus({ ...envelope, verification: { ...pending, environment: "live" } }), false);
  assert.equal(helpers.backgroundStatusLabel("verified"), "Approved (sandbox)");
});

test("tutor identity panel and application fail closed while status is loading or unavailable", () => {
  const compilePanel = react => load("components/verification/TutorVerificationPanel.js", {
    react,
    "@/components/Icons": { Icon: () => null },
    "@/components/TutorApplicationDraft": () => null,
    "@/lib/backgroundVerification": helpers,
  }).TutorVerificationPanel;
  const identityLoading = renderToStaticMarkup(React.createElement(compilePanel(React)));
  assert.match(identityLoading, /Loading verification history/);
  assert.match(identityLoading, /disabled[^>]*>Verify my identity/);
  assert.doesNotMatch(identityLoading, /Not started|No verification records|Approved/);

  let index = 0;
  const identityErrorReact = {
    ...React, useEffect() {},
    useState(initial) {
      const slot = index++;
      return [slot === 1 ? false : slot === 3
        ? "Unable to load verification history. Please refresh." : initial, () => {}];
    },
  };
  const identityError = renderToStaticMarkup(React.createElement(compilePanel(identityErrorReact)));
  assert.match(identityError, /Unable to load verification history/);
  assert.match(identityError, /disabled[^>]*>Verify my identity/);
  assert.doesNotMatch(identityError, /Not started|No verification records|Approved/);

  const compileApplication = react => load("components/TutorApplicationDraft.js", {
    react,
  }).default;
  const loading = renderToStaticMarkup(React.createElement(compileApplication(React)));
  assert.match(loading, /Loading application status/);
  assert.doesNotMatch(loading, /Not started|Application successfully submitted|has been approved|Start application|Continue application|Submit application|Submit sample document/i);
  const unavailableReact = {
    ...React, useEffect() {},
    useState(initial) { return [initial === "loading" ? "unavailable" : initial, () => {}]; },
  };
  const unavailable = renderToStaticMarkup(React.createElement(compileApplication(unavailableReact)));
  assert.match(unavailable, /Application status is unavailable/);
  assert.match(unavailable, /Refresh application status/);
  assert.doesNotMatch(unavailable, /Not started|Application successfully submitted|has been approved|Start application|Continue application|Submit application|Submit sample document/i);
});

test("conflicts and ambiguous review responses never claim that the local action succeeded", () => {
  const data = { success: true, environment: "test", verification: reviewed };
  assert.equal(helpers.reviewOutcome({ ok: true, status: 200 }, data, "8", "start-review"), "confirmed");
  assert.equal(helpers.reviewOutcome({ ok: true, status: 200 }, data, "9", "start-review"), "uncertain");
  assert.equal(helpers.reviewOutcome({ ok: false, status: 409 }, {}, "8", "start-review"), "changed");
  assert.equal(helpers.reviewOutcome({ ok: false, status: 502 }, {}, "8", "start-review"), "uncertain");
  const reconciled = helpers.reviewMessage("uncertain", reviewed);
  assert.match(reconciled, /could not be confirmed/);
  assert.match(reconciled, /Current status: Under review/);
  assert.doesNotMatch(reconciled, /saved/);
});

test("admin review proxy rejects a foreign origin, then forwards the bodyless trusted write with no cache", async () => {
  const origin = "https://app.fixture.example";
  let calls = 0;
  let loseResponse = false;
  const handlers = load("app/api/admin/background-verifications/[[...path]]/route.js", {
    "next/server": { NextResponse: { json: Response.json.bind(Response) } },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "synthetic-cookie" }) }) },
  }, {
    URL, AbortSignal, setTimeout, clearTimeout, console: { error() {} },
    process: { env: { APP_ORIGIN: origin, API_URL: "https://api.fixture.example" } },
    async fetch(url, options) {
      calls++;
      assert.equal(String(url), "https://api.fixture.example/api/admin/background-verifications/8/start-review");
      assert.equal(options.headers.Authorization, "Bearer synthetic-cookie");
      assert.equal(options.body, undefined);
      assert.equal(options.cache, "no-store");
      if (loseResponse) throw new Error("Synthetic network failure");
      return Response.json({ success: true, environment: "test", verification: reviewed });
    },
  });
  const context = { params: { path: ["8", "start-review"] } };
  const run = siteOrigin => handlers.POST(new Request(origin + "/api/admin/background-verifications/8/start-review", {
    method: "POST", headers: { Origin: siteOrigin, "Sec-Fetch-Site": "same-origin" },
  }), context);
  assert.equal((await run("https://foreign.fixture.example")).status, 403);
  assert.equal(calls, 0);
  const success = await run(origin);
  assert.equal(success.status, 200);
  assert.equal(success.headers.get("cache-control"), "private, no-store");
  assert.equal((await success.json()).verification.status, "under_review");
  loseResponse = true;
  const unavailable = await run(origin);
  assert.equal(unavailable.status, 502);
  const body = await unavailable.json();
  assert.doesNotMatch(JSON.stringify(body), /Synthetic network failure/);
  assert.equal(helpers.reviewOutcome(unavailable, body, "8", "start-review"), "uncertain");
});

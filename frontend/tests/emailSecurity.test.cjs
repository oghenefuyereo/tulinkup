"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const ts = require("typescript");

function compile(file, globals = {}, imports = {}) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: file.replace(/\.js$/, ".jsx"),
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: id => imports[id] ?? require(id), ...globals });
  return exports;
}

test("verification page renders a masked address and a pasteable one-time-code field", () => {
  const { default: Form } = compile("components/AccountEmailForm.js", {}, {
    "next/link": ({ children }) => React.createElement("a", null, children),
    "@/context/AuthContext": { useAuth: () => ({ user: { maskedEmail: "S•••@school.example" } }) },
  });
  const html = renderToStaticMarkup(React.createElement(Form, { mode: "verify-email" }));
  assert.match(html, /S•••@school\.example/);
  assert.match(html, /autocomplete="one-time-code"/i);
  assert.match(html, /inputMode="numeric"/i);
  assert.match(html, />Send verification email<\/button>/);
  assert.doesNotMatch(html, /type="email"/);
  assert.match(html, /Log out/);
});

test("signed-in code verification uses the session email and clears the invalidated session", async () => {
  const calls = [];
  const states = [];
  let cursor = 0;
  let cleared = 0;
  const { default: Form } = compile("components/AccountEmailForm.js", {
    fetch: async (url, options) => {
      calls.push([url, JSON.parse(options.body)]);
      return Response.json({ message: "Request accepted." });
    },
  }, {
    react: {
      useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = initial;
        return [states[index], value => { states[index] = value; }];
      },
      useEffect() {},
    },
    "next/link": "a",
    "@/context/AuthContext": {
      useAuth: () => ({
        user: cleared ? null : { maskedEmail: "S•••@school.example" },
        clearUser: () => { cleared++; },
      }),
    },
  });

  function render() {
    cursor = 0;
    return Form({ mode: "verify-email" });
  }

  function find(element, predicate) {
    if (!React.isValidElement(element)) return undefined;
    if (predicate(element)) return element;
    return React.Children.toArray(element.props.children)
      .map(child => find(child, predicate)).find(Boolean);
  }

  const send = find(render(), element => element.props.children === "Send verification email");
  send.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(renderToStaticMarkup(render()), /Resend in 60s/);

  const enterCode = find(render(), element => element.props.autoComplete === "one-time-code").props.onInput;
  const submitButton = () => find(render(), element => element.props.type === "submit");
  assert.equal(submitButton().props.disabled, true);
  enterCode({ currentTarget: { value: "01234" } });
  assert.equal(submitButton().props.disabled, true);
  enterCode({ currentTarget: { value: "012345" } });
  assert.equal(submitButton().props.disabled, false);
  await find(render(), element => element.type === "form")
    .props.onSubmit({ preventDefault() {} });
  assert.deepEqual(calls, [
    ["/api/auth/resend-verification", {}],
    ["/api/auth/verify-email", { code: "012345" }],
  ]);
  assert.equal(cleared, 1);
  const html = renderToStaticMarkup(render());
  assert.match(html, /href="\/login">Sign in<\/a>/);
  assert.doesNotMatch(html, /one-time-code/);
});

test("opening a verification fragment does not redeem it before user confirmation", () => {
  const value = "a".repeat(64);
  const updates = [];
  const replaced = [];
  let hashChange;
  const historyState = { navigation: true };
  const window = {
    location: { hash: "#token=" + value, pathname: "/verify-email", search: "?source=email" },
    history: {
      state: historyState,
      replaceState: (state, _title, pathname) => replaced.push([state, pathname]),
    },
    setTimeout: fn => fn(),
    addEventListener: (name, handler) => {
      assert.equal(name, "hashchange");
      hashChange = handler;
    },
  };
  const { default: Form } = compile("components/AccountEmailForm.js", {
    window, URLSearchParams, fetch: () => assert.fail("Opening the link must not make a request"),
  }, {
    "react": { useState: initial => [initial, item => updates.push(item)], useEffect: effect => effect() },
    "next/link": () => null,
    "@/context/AuthContext": { useAuth: () => ({ user: null }) },
  });
  Form({ mode: "verify-email" });
  assert.deepEqual(updates, [value, "", false, "", "", ""]);
  assert.deepEqual(replaced, [[historyState, "/verify-email?source=email"]]);

  const second = "b".repeat(64);
  window.location.hash = "#token=" + second;
  hashChange();
  assert.deepEqual(updates.slice(6), [second, "", false, "", "", ""]);
  assert.deepEqual(replaced[1], [historyState, "/verify-email?source=email"]);
});

test("registration returns a generic acceptance without attempting auto-login", async () => {
  const calls = [];
  const { POST } = compile("app/api/auth/register/route.js", {
    process: { env: { API_URL: "https://api.example" } }, AbortSignal,
    fetch: async (url, options) => {
      calls.push([url, JSON.parse(options.body)]);
      return Response.json({ success: true, message: "If eligible, check your inbox." }, { status: 202 });
    },
  }, { "next/server": { NextResponse: { json: (...args) => Response.json(...args) } } });
  const response = await POST(new Request("https://example.test/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ fullName: "Fixture", email: "User+tag@Example.test", role: "student", password: "Ignored" }),
  }));
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.deepEqual(await response.json(), { message: "If eligible, check your inbox." });
  assert.deepEqual(calls, [["https://api.example/api/auth/register", {
    full_name: "Fixture", email: "User+tag@Example.test", role: "student",
  }]]);
});

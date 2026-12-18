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
  vm.runInNewContext(outputText, {
    exports,
    require: id => {
      if (id === "@/components/AuthCard") return compile("components/AuthCard.jsx");
      if (Object.hasOwn(imports, id)) return imports[id];
      if (file === "components/AccountEmailForm.js" && id === "./PasswordField") {
        return compile("components/PasswordField.jsx");
      }
      return require(id);
    },
    ...globals,
  });
  return exports;
}

test("verification page renders a masked address and a pasteable one-time-code field", () => {
  const { default: Form } = compile("components/AccountEmailForm.js", {}, {
    "next/link": ({ href, children }) => React.createElement("a", { href }, children),
    "@/context/AuthContext": { useAuth: () => ({ user: { maskedEmail: "S•••@school.example" } }) },
  });
  const html = renderToStaticMarkup(React.createElement(Form, { mode: "verify-email" }));
  assert.match(html, /S•••@school\.example/);
  assert.match(html, /autocomplete="one-time-code"/i);
  assert.match(html, /inputMode="numeric"/i);
  assert.match(html, />Send verification email<\/button>/);
  assert.doesNotMatch(html, /type="email"/);
  assert.match(html, /Log out/);
  assert.match(html, /href="\/forgot-password">Account recovery<\/a>/);
  assert.doesNotMatch(html, /Request a new reset link/);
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

test("reset form waits for token inspection and only renders proof for a valid administrator link", async () => {
  for (const scenario of [
    { status: 200, data: { success: true, requiresRecoveryProof: false } },
    { status: 200, data: { success: true, requiresRecoveryProof: true } },
    { status: 400, data: { error: "Invalid or expired link.", requiresRecoveryProof: true } },
    { status: 429, data: { error: "Too many requests." } },
  ]) {
    const token = "c".repeat(64);
    const requests = [];
    const states = [];
    let cursor = 0;
    let effects = [];
    let resolveInspection;
    const body = new Promise(resolve => { resolveInspection = resolve; });
    const { default: Form } = compile("components/AccountEmailForm.js", {
      URLSearchParams, AbortController, TextEncoder,
      window: {
        location: { hash: "#token=" + token, pathname: "/reset-password", search: "?role=admin" },
        history: { replaceState() {} },
        setTimeout: fn => fn(),
        addEventListener() {},
      },
      fetch: async (url, options) => {
        requests.push([url, JSON.parse(options.body)]);
        return body;
      },
    }, {
      react: {
        useState(initial) {
          const index = cursor++;
          if (!(index in states)) states[index] = initial;
          return [states[index], value => { states[index] = value; }];
        },
        useEffect: effect => effects.push(effect),
      },
      "next/link": "a",
      "@/context/AuthContext": { useAuth: () => ({ user: { role: "admin" } }) },
    });

    function render() {
      cursor = 0;
      effects = [];
      return renderToStaticMarkup(Form({ mode: "reset-password" }));
    }

    assert.match(render(), /Checking reset link/);
    effects[0]();
    assert.match(render(), /Checking reset link/);
    effects[1]();
    assert.doesNotMatch(render(), /New password|Administrator recovery proof/);
    assert.deepEqual(requests, [["/api/auth/reset-password/requirements", { token }]]);
    resolveInspection(Response.json(scenario.data, { status: scenario.status }));
    await new Promise(resolve => setImmediate(resolve));

    const html = render();
    assert.match(html, /href="\/forgot-password">Request a new reset link<\/a>/);
    assert.doesNotMatch(html, />Account recovery<\/a>/);
    if (scenario.status === 200) {
      assert.match(html, /New password/);
      assert.match(html, /Confirm password/);
      assert.match(html, />Reset password<\/button>/);
      assert.equal(html.includes("Administrator recovery proof"), scenario.data.requiresRecoveryProof);
      assert.equal(html.includes("separately from the reset email"), scenario.data.requiresRecoveryProof);
      if (scenario.data.requiresRecoveryProof) assert.match(html, /required="" pattern="\[a-f0-9\]\{64\}"/);
    } else {
      assert.doesNotMatch(html, /New password|Administrator recovery proof/);
      assert.match(html, scenario.status === 400 ? /invalid, expired, or already used/ : /Try again/);
    }
  }
});

test("forgot password explains the additional administrator step without exposing account information", () => {
  const { default: Form } = compile("components/AccountEmailForm.js", {}, {
    "next/link": "a",
    "@/context/AuthContext": { useAuth: () => ({ user: null }) },
  });
  const html = renderToStaticMarkup(React.createElement(Form, { mode: "forgot-password" }));
  assert.match(html, /password reset link/);
  assert.match(html, /authorized TuLinkUp operator for separate recovery proof before requesting a reset link/);
  assert.match(html, />Send reset link<\/button>/);
  assert.doesNotMatch(html, /type="password"/);
});

test("requirements proxy forwards only the token and strips identity fields", async () => {
  const calls = [];
  const { forwardAccountEmail } = compile("app/api/auth/accountEmailProxy.js", {
    process: { env: { API_URL: "https://backend.example" } }, AbortSignal,
    fetch: async (url, options) => {
      calls.push([url, JSON.parse(options.body)]);
      return Response.json({ success: true, requiresRecoveryProof: false, role: "student", email: "private@example.test" });
    },
  }, {
    "next/server": { NextResponse: { json: (...args) => Response.json(...args) } },
    "@/lib/authMutationSecurity": compile("lib/authMutationSecurity.js"),
    "@/lib/session": { fetchSessionUser: () => assert.fail("Preflight should use the reset token only") },
  });
  const origin = "https://frontend.example";
  const token = "d".repeat(64);
  const request = {
    headers: new Headers({ origin }), nextUrl: new URL(origin),
    json: async () => ({ token, role: "admin", requiresRecoveryProof: true }),
  };
  const response = await forwardAccountEmail(request, "reset-password/requirements");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.deepEqual(await response.json(), { success: true, requiresRecoveryProof: false });
  assert.deepEqual(calls, [["https://backend.example/api/auth/reset-password/requirements", { token }]]);

  request.headers.set("Origin", "https://outside.example");
  assert.equal((await forwardAccountEmail(request, "reset-password/requirements")).status, 403);
  assert.equal(calls.length, 1);
});

test("password field starts masked, toggles without submission and preserves input", () => {
  const { default: PasswordField } = compile("components/PasswordField.jsx");
  const html = renderToStaticMarkup(React.createElement(PasswordField, {
    label: "New password", autoComplete: "new-password", required: true, minLength: 8,
    value: "Example-only-123!", onChange() {},
  }));
  assert.match(html, /type="password"/);
  assert.match(html, /type="button"/);
  assert.match(html, /aria-label="Show password"/);
  assert.match(html, /autocomplete="new-password"/i);

  function createField(label) {
    let visible = false;
    let initialized = false;
    let value = "Example-only-123!";
    const { default: Field } = compile("components/PasswordField.jsx", {}, {
      react: {
        useId: () => label.replaceAll(" ", "-"),
        useState(initial) {
          if (!initialized) {
            visible = initial;
            initialized = true;
          }
          return [visible, update => {
            visible = typeof update === "function" ? update(visible) : update;
          }];
        },
      },
    });
    function find(element, type) {
      if (!React.isValidElement(element)) return undefined;
      if (element.type === type) return element;
      return React.Children.toArray(element.props.children)
        .map(child => find(child, type)).find(Boolean);
    }
    function render() {
      const tree = Field({
        label, value, autoComplete: "new-password",
        onChange: event => { value = event.target.value; },
      });
      return { input: find(tree, "input").props, button: find(tree, "button").props };
    }
    return { render };
  }

  const first = createField("New password");
  const second = createField("Confirm password");
  assert.equal(first.render().input.type, "password");
  assert.equal(second.render().input.type, "password");
  first.render().input.onChange({ target: { value: "Edited-example-123!" } });
  assert.equal(first.render().button.type, "button");
  first.render().button.onClick();
  assert.equal(first.render().input.type, "text");
  assert.equal(first.render().button["aria-label"], "Hide password");
  assert.equal(first.render().input.value, "Edited-example-123!");
  assert.equal(second.render().input.type, "password");

  first.render().button.onClick();
  assert.equal(first.render().input.type, "password");
  assert.equal(first.render().button["aria-label"], "Show password");
  assert.equal(first.render().input.value, "Edited-example-123!");
});

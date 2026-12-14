"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "../src/services/socialAuthService.js"),
  "utf8"
);

function setup(options = {}) {
  const calls = [];
  const verifiedAt = "2026-12-14T12:00:00Z";

  const user = {
    id: "15",
    full_name: "Test Student",
    email: "student@gmail.com",
    role: "student",
    account_status: "active",
    session_version: 1,
    email_verified_at: null,
    ...options.user
  };

  const client = {
    async query(sql, params) {
      calls.push({ sql, params });

      if (sql.includes("FROM public.oauth_accounts")) {
        return { rows: [user] };
      }

      if (sql.includes("UPDATE public.users")) {
        return {
          rows: options.updateFails
            ? []
            : [{ email_verified_at: verifiedAt }]
        };
      }

      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) {
        return { rows: [] };
      }

      throw new Error("Unexpected SQL: " + sql);
    },

    release() {}
  };

  const dependencies = {
    "node:crypto": {},
    bcryptjs: {},
    "./authSessionService": {
      issueSession: () => "test-session"
    },
    "../config/db": {
      connect: async () => client
    },
    "../utils/accountEmailAddress": {
      normalizeEmail: value =>
        typeof value === "string"
          ? value.trim().toLowerCase()
          : null,
      validateSignupEmail: async () => {}
    },
    "./accountEmailService": {
      enabled: () => true,
      queueEmail: async () => {}
    },
    "../middleware/authMiddleware": {
      emailVerificationRequired: account =>
        !account.email_verified_at
    },
    "./legalAcceptanceService": {}
  };

  const module = { exports: {} };

  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    process: {
      env: { JWT_SECRET: "synthetic-test-secret" }
    },
    require(name) {
      if (!(name in dependencies)) {
        throw new Error("Unexpected dependency: " + name);
      }
      return dependencies[name];
    }
  });

  const identity = {
    provider: "google",
    providerUserId: "test-provider-id",
    email: "student@gmail.com",
    emailOwnershipConfirmed: true,
    fullName: "Test Student",
    ...options.identity
  };

  return {
    user,
    calls,
    verifiedAt,
    login: () =>
      module.exports.authenticateSocialUser(identity),
    updates: () =>
      calls.filter(call =>
        call.sql.includes("UPDATE public.users")
      )
  };
}

for (const provider of ["google", "github"]) {
  test(`${provider} repairs missing trusted verification`, async () => {
    const ctx = setup({ identity: { provider } });

    const result = await ctx.login();

    assert.equal(result.user.verificationRequired, false);
    assert.equal(ctx.user.email_verified_at, ctx.verifiedAt);
    assert.equal(ctx.updates().length, 1);
    assert.equal(ctx.updates()[0].params[0], "15");
    assert.equal(ctx.updates()[0].params[1], "student@gmail.com");
    assert.ok(ctx.calls.some(call => call.sql === "COMMIT"));
  });
}

test("preserves existing verification", async () => {
  const ctx = setup({
    user: { email_verified_at: "2026-01-01T00:00:00Z" }
  });

  await ctx.login();

  assert.equal(ctx.updates().length, 0);
  assert.equal(
    ctx.user.email_verified_at,
    "2026-01-01T00:00:00Z"
  );
});

test("does not trust non-authoritative email", async () => {
  const ctx = setup({
    identity: { emailOwnershipConfirmed: false }
  });

  const result = await ctx.login();

  assert.equal(ctx.updates().length, 0);
  assert.equal(result.user.verificationRequired, true);
});

test("does not verify a mismatched email", async () => {
  const ctx = setup({
    identity: { email: "different@gmail.com" }
  });

  await ctx.login();

  assert.equal(ctx.updates().length, 0);
  assert.equal(ctx.user.email_verified_at, null);
});

for (const status of ["suspended", "removed"]) {
  test(`rejects ${status} accounts`, async () => {
    const ctx = setup({
      user: { account_status: status }
    });

    await assert.rejects(ctx.login(), { status: 403 });

    assert.equal(ctx.updates().length, 0);
    assert.ok(ctx.calls.some(call => call.sql === "ROLLBACK"));
  });
}

test("rejects administrator social authentication", async () => {
  const ctx = setup({
    user: { role: "admin" }
  });

  await assert.rejects(ctx.login(), { status: 403 });

  assert.equal(ctx.updates().length, 0);
});

test("rolls back unsuccessful verification repair", async () => {
  const ctx = setup({ updateFails: true });

  await assert.rejects(ctx.login(), { status: 403 });

  assert.ok(ctx.calls.some(call => call.sql === "ROLLBACK"));
  assert.ok(!ctx.calls.some(call => call.sql === "COMMIT"));
});

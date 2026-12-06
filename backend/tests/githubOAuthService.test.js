"use strict";

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { verifyGitHubIdentity } = require("../src/services/githubOAuthService");

Object.assign(process.env, {
  GITHUB_CLIENT_ID: "fixture",
  GITHUB_CLIENT_SECRET: "fixture",
  GITHUB_REDIRECT_URI: "https://fixture.example/api/auth/github/callback",
});
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

function mockGitHub(emails) {
  global.fetch = async url => {
    if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "synthetic" });
    if (url === "https://api.github.com/user") return Response.json({ id: 123, login: "fixture" });
    assert.equal(url, "https://api.github.com/user/emails");
    return Response.json(emails);
  };
}

test("GitHub trusts only a provider-verified primary address", async () => {
  mockGitHub([
    { email: "secondary@example.test", primary: false, verified: true },
    { email: "Primary+tag@EXAMPLE.test", primary: true, verified: true },
  ]);
  const identity = await verifyGitHubIdentity("fixture-code", "a".repeat(43));
  assert.equal(identity.email, "Primary+tag@example.test");
  assert.equal(identity.emailOwnershipConfirmed, true);
});

test("GitHub rejects unverified, nonprimary, and noreply addresses", async () => {
  for (const email of [
    { email: "bad@example.test", primary: true, verified: false },
    { email: "bad@example.test", primary: false, verified: true },
    { email: "123+fixture@users.noreply.github.com", primary: true, verified: true },
  ]) {
    mockGitHub([email]);
    await assert.rejects(verifyGitHubIdentity("fixture-code", "a".repeat(43)), /email/i);
  }
});

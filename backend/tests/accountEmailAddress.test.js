"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEmail, validateSignupEmail } = require("../src/utils/accountEmailAddress");

function dnsError(code) { throw Object.assign(new Error(code), { code }); }

test("account addresses retain mailbox case, dots and aliases", () => {
  assert.equal(normalizeEmail("  Student.Tutor+notes@School.Example  "), "Student.Tutor+notes@school.example");
  assert.equal(normalizeEmail("Coach@école.example"), "Coach@xn--cole-9oa.example");
  for (const value of ["a..b@school.example", ".a@school.example", "a@-school.example", "a@school..example", "a@10.0.0.1", "a@foo/bar.example", "a@school.example#", "a@school.example.", "á@school.example", "x\ny@school.example"]) {
    assert.equal(normalizeEmail(value), null, value);
  }
});

test("signup accepts explicit MX and implicit SMTP routing, including IPv6", async () => {
  const hosts = [];
  const resolver = {
    resolveMx: async () => [{ priority: 0, exchange: "smtp.school.example" }],
    resolve4: async host => { hosts.push(host); return ["192.0.2.1"]; },
    resolve6: async () => dnsError("ENODATA"),
  };
  assert.equal(await validateSignupEmail("A+tag@school.example", resolver), "A+tag@school.example");
  assert.deepEqual(hosts, ["smtp.school.example"]);
  assert.equal(await validateSignupEmail("Parent@business.example", {
    resolveMx: async () => dnsError("ENODATA"),
    resolve4: async () => dnsError("ENODATA"),
    resolve6: async () => ["2001:db8::1"],
  }), "Parent@business.example");
});

test("signup rejects known disposable, NXDOMAIN, null MX and unusable mail routing", async () => {
  for (const domain of ["mailinator.com", "mx.mailinator.com"]) {
    await assert.rejects(validateSignupEmail("a@" + domain, {
      resolveMx: async () => assert.fail("A blocked address should skip DNS"),
    }), { status: 400 });
  }
  for (const resolveMx of [
    async () => dnsError("ENOTFOUND"),
    async () => [{ priority: 0, exchange: "" }],
    async () => [{ priority: 0, exchange: "." }],
    async () => [{ priority: 10, exchange: "broken.example" }],
  ]) {
    await assert.rejects(validateSignupEmail("a@school.example", {
      resolveMx, resolve4: async () => dnsError("ENODATA"), resolve6: async () => dnsError("ENODATA"),
    }), { status: 400 });
  }
});

test("transient DNS errors do not become permanent address rejections", async () => {
  for (const code of ["ETIMEOUT", "ESERVFAIL"]) {
    await assert.rejects(validateSignupEmail("a@school.example", {
      resolveMx: async () => dnsError(code),
    }), { status: 503 });
  }
  await assert.rejects(validateSignupEmail("a@school.example", {
    resolveMx: async () => dnsError("ENODATA"),
    resolve4: async () => dnsError("ESERVFAIL"),
    resolve6: async () => dnsError("ENODATA"),
  }), { status: 503 });
});

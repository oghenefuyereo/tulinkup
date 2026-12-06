"use strict";

const { domainToASCII } = require("node:url");
const { Resolver } = require("node:dns/promises");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const localPart = /^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~]+(?:\.[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~]+)*$/;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function normalizeEmail(value) {
  if (typeof value !== "string" || value.length > 1024) return null;
  const address = value.trim();
  const parts = address.split("@");
  if (parts.length !== 2 || !localPart.test(parts[0]) || parts[0].length > 64 ||
      !/^[\p{L}\p{N}\p{M}.-]+$/u.test(parts[1])) return null;
  const domain = domainToASCII(parts[1]).toLowerCase();
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every(label => domainLabel.test(label)) ||
      /^\d+$/.test(labels.at(-1))) return null;
  const email = parts[0] + "@" + domain;
  return email.length <= 254 ? email : null;
}

function emailFault(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

let disposableDomains;
function isDisposableDomain(domain) {
  disposableDomains ??= new Set(readFileSync(join(__dirname, "../data/disposable-email-domains.txt"), "utf8").trim().split(/\r?\n/));
  for (let suffix = domain; suffix.includes("."); suffix = suffix.slice(suffix.indexOf(".") + 1)) {
    if (disposableDomains.has(suffix)) return true;
  }
  return false;
}

async function lookup(query) {
  try {
    return { records: await query() };
  } catch (error) {
    if (error.code === "ENODATA") return { records: [] };
    if (error.code === "ENOTFOUND") return { records: [], nonexistent: true };
    return { records: [], temporary: true };
  }
}

async function addresses(resolver, host) {
  const results = await Promise.all([
    lookup(() => resolver.resolve4(host)),
    lookup(() => resolver.resolve6(host)),
  ]);
  return {
    usable: results.some(result => result.records.length > 0),
    temporary: results.some(result => result.temporary),
  };
}

async function validateSignupEmail(value, resolver = new Resolver({ timeout: 1500, tries: 1 })) {
  const email = normalizeEmail(value);
  if (!email) throw emailFault("Enter a valid email address.");
  const domain = email.split("@")[1];
  if (isDisposableDomain(domain)) throw emailFault("Use a non-disposable email address.");

  const mx = await lookup(() => resolver.resolveMx(domain));
  if (mx.temporary) throw emailFault("Email domain validation is temporarily unavailable. Try again shortly.", 503);
  if (mx.nonexistent || mx.records.some(record => !record.exchange || record.exchange === ".")) {
    throw emailFault("This email domain does not accept mail.");
  }

  const targets = mx.records.length
    ? [...new Set(mx.records.sort((a, b) => a.priority - b.priority).map(record => record.exchange))].slice(0, 10)
    : [domain];
  const results = await Promise.all(targets.map(host => addresses(resolver, host)));
  if (results.some(result => result.usable)) return email;
  if (results.some(result => result.temporary) || mx.records.length > targets.length) {
    throw emailFault("Email domain validation is temporarily unavailable. Try again shortly.", 503);
  }
  throw emailFault("This email domain does not accept mail.");
}

module.exports = { normalizeEmail, validateSignupEmail };

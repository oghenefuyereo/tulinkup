const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { TERMS_VERSION, PRIVACY_VERSION, REGISTRATION_METHODS } = require("../src/config/legal");
const { validateLegalAcceptance, recordLegalAcceptance } = require("../src/services/legalAcceptanceService");

async function termsDocument() {
  const source = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/content/termsOfService.js"), "utf8");
  return (await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"))).termsOfService;
}

test("frontend and backend agree on the revised draft version", async () => {
  assert.equal((await termsDocument()).version, TERMS_VERSION);
  assert.equal(TERMS_VERSION, "1.1-draft");
});

test("pricing and commission terms preserve free tutoring and recorded agreements", async () => {
  const terms = await termsDocument();
  const price = terms.sections.find(s => s.id === "pricing");
  const payments = terms.sections.find(s => s.id === "payments");
  assert.match(price.items.join(" "), /free sessions/);
  assert.match(price.items.join(" "), /do not retroactively change/);
  assert.doesNotMatch(price.items.join(" "), /CAD \$0 to|capacity: 20|CAD \$100/);
  assert.match(payments.paragraphs.join(" "), /apply prospectively/);
  assert.match(payments.paragraphs.join(" "), /Free tutoring carries no platform commission/);
});

test("new registrations accept the current draft and reject the obsolete version", () => {
  const accepted = {termsAccepted: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION};
  assert.equal(validateLegalAcceptance(accepted), true);
  assert.throws(() => validateLegalAcceptance({...accepted, termsVersion: "1.0-draft"}), /changed/);
  assert.throws(() => validateLegalAcceptance({...accepted, termsAccepted: false}), /Accept/);
});

test("acceptance records retain the exact submitted version without rewriting old records", async () => {
  const method = REGISTRATION_METHODS[0];
  let calls = 0;
  const client = {query: async (sql, values) => {
    calls++;
    assert.match(sql, /INSERT INTO public.user_legal_acceptances/);
    assert.deepEqual(values, [123, TERMS_VERSION, PRIVACY_VERSION, method]);
    return {rows: [{terms_version: TERMS_VERSION}]};
  }};
  const result = await recordLegalAcceptance(client, {
    userId: 123, registrationMethod: method, termsAccepted: true,
    termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION
  });
  assert.equal(result.terms_version, "1.1-draft");
  assert.equal(calls, 1);
});

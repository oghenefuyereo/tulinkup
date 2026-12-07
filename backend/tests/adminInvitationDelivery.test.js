"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, readFile, readdir, stat, rm, chmod } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { sendEmail } = require("../src/services/emailService");

test("invitation mail cannot fall through to the provider and is stored only in a private local outbox", async t => {
  const directory = await mkdtemp(join(tmpdir(), "tulinkup-invitation-fixture-"));
  const originalFetch = global.fetch;
  t.after(async () => {
    global.fetch = originalFetch;
    await rm(directory, { recursive: true, force: true });
  });
  global.fetch = () => assert.fail("Invitation attempted network delivery");
  const settings = {
    NODE_ENV: "production", EMAIL_ENABLED: "true", ADMIN_INVITATION_LOCAL_OUTBOX: directory,
    RESEND_API_KEY: "synthetic-placeholder", EMAIL_FROM: "service@example.test",
  };
  for (const [name, value] of Object.entries(settings)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => previous === undefined ? delete process.env[name] : process.env[name] = previous);
  }
  const message = {
    to: "fixture@example.test", subject: "Synthetic test message", text: "Local test delivery",
    html: "<p>Local test delivery</p>", localInvitation: true, idempotencyKey: "admin-invite:" + randomUUID() + ":" + randomUUID(),
  };
  await assert.rejects(sendEmail(message), { code: "LOCAL_INVITATION_NOT_CONFIGURED" });
  process.env.NODE_ENV = "test";
  await chmod(directory, 0o755);
  await assert.rejects(sendEmail(message), { code: "LOCAL_INVITATION_NOT_CONFIGURED" });
  await chmod(directory, 0o700);
  assert.deepEqual(await sendEmail(message), { sent: true });
  const [file] = await readdir(directory);
  assert.equal((await stat(join(directory, file))).mode & 0o777, 0o600);
  assert.match(await readFile(join(directory, file), "utf8"), /Local test delivery/);
  await assert.rejects(sendEmail(message), { code: "EEXIST" });
});

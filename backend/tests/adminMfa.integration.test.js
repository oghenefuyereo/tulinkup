"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { authenticator } = require("./helpers/syntheticWebAuthn");

const socket = process.env.MFA_TEST_SOCKET;
const databaseName = process.env.MFA_TEST_DATABASE || "tulinkup_mfa_test";
const origin = "https://admin.fixture.example";
const rp = "admin.fixture.example";
const password = "Synthetic MFA fixture password";

test("administrator MFA, recovery and bound action approval on PostgreSQL", {
  skip: !socket && "Set MFA_TEST_SOCKET to a fresh private PostgreSQL fixture",
}, async t => {
  assert.ok(path.isAbsolute(socket));
  const pool = new Pool({ host: socket, port: 55439, database: databaseName, user: "messaging_test_admin", ssl: false });
  t.after(() => pool.end());
  const { rows: [fixture] } = await pool.query("SELECT current_database() AS name, to_regclass('public.users') AS users");
  assert.equal(fixture.name, databaseName);
  assert.equal(fixture.users, null);
  await pool.query(`
    CREATE TABLE users (
      id bigint PRIMARY KEY, email text NOT NULL UNIQUE, full_name text NOT NULL DEFAULT 'Synthetic user',
      role text NOT NULL, account_status text NOT NULL DEFAULT 'active', password_hash text NOT NULL
    );
    CREATE TABLE oauth_accounts (
      user_id bigint NOT NULL REFERENCES users(id), provider text NOT NULL, provider_user_id text NOT NULL,
      UNIQUE(provider, provider_user_id)
    );
    GRANT SELECT, INSERT, UPDATE ON users TO tulinkup_backend;
    GRANT SELECT ON oauth_accounts TO tulinkup_backend;
  `);
  for (const name of ["011_account_email_security", "017_account_email_ownership", "019_admin_rbac",
    "020_rbac_security", "021_admin_mfa", "022_emergency_admin_recovery", "023_administrator_management"]) {
    await pool.query(readFileSync(path.join(__dirname, "../migrations", name + ".sql"), "utf8"));
  }
  const hash = await bcrypt.hash(password, 4);
  await pool.query(`
    INSERT INTO users (id,email,role,password_hash,email_verified_at)
    VALUES (1,'admin@example.test','admin',$1,now()),
           (2,'delegate@example.test','admin',$1,now()),
           (3,'student@example.test','student',$1,NULL),
           (4,'tutor@example.test','tutor',$1,NULL)
  `, [hash]);
  await pool.query("INSERT INTO admin_access (user_id,tier) VALUES (1,'super_admin'), (2,'admin')");

  const database = {
    async connect() {
      const client = await pool.connect();
      try {
        await client.query("SET ROLE tulinkup_backend");
        const release = client.release.bind(client);
        client.release = () => release(true);
        return client;
      } catch (error) {
        client.release(true);
        throw error;
      }
    },
    async query(...args) {
      const client = await this.connect();
      try { return await client.query(...args); } finally { client.release(); }
    },
  };
  const dbFile = require.resolve("../src/config/db");
  require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, exports: database };
  process.env.JWT_SECRET = "synthetic-mfa-integration-signing-key";
  process.env.ADMIN_MFA_ORIGIN = origin;
  process.env.ADMIN_MFA_RP_ID = rp;
  process.env.ADMIN_INVITATIONS_ENABLED = "false";
  process.env.EMAIL_VERIFICATION_REQUIRED = "false";

  const { login } = require("../src/controllers/authController");
  const { authenticate } = require("../src/middleware/authMiddleware");
  const mfa = require("../src/services/adminMfaService");
  const { issueSession, sessionDigest, verifySession } = require("../src/services/authSessionService");
  const { digest } = require("../src/services/adminMfaState");
  const { changeAdministrator } = require("../src/services/adminManagementService");

  function call(handler, { body = {}, token } = {}) {
    return new Promise((resolve, reject) => {
      const req = { body, ip: "synthetic-mfa-fixture", headers: token ? { authorization: "Bearer " + token } : {} };
      const res = { statusCode: 200, set() {}, status(value) { this.statusCode = value; return this; },
        json(data) { resolve({ status: this.statusCode, data }); } };
      Promise.resolve(handler(req, res, () => res.json(req.user))).catch(reject);
    });
  }
  const signIn = (email = "admin@example.test") => call(login, { body: { email, password } });
  const session = token => call(authenticate, { token });
  async function approve(purpose, userId = 1) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(readFileSync(path.join(__dirname, "../scripts/approveAdminMfa.sql"), "utf8"));
      const { rows: [user] } = await client.query("SELECT session_version FROM users WHERE id = $1", [userId]);
      const { rows: [result] } = await client.query(
        "SELECT pg_temp.approve_admin_mfa($1,$2,$3,$4) AS approved", [userId, user.session_version, purpose, randomUUID()]
      );
      assert.equal(result.approved, true);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(true); }
  }

  const key = authenticator(origin, rp);
  const backup = authenticator(origin, rp, { synced: true });
  let enrolled;

  await t.test("password and legacy admin JWTs cannot enter; operator-approved enrollment needs two distinct credentials including a synced passkey", async () => {
    for (const role of ["student", "tutor"]) assert.equal((await signIn(role + "@example.test")).status, 200);
    const passwordOnly = await signIn();
    assert.equal(passwordOnly.status, 202);
    assert.equal(passwordOnly.data.token, undefined);
    assert.equal((await session(passwordOnly.data.pendingToken)).status, 401);
    const legacy = issueSession({ id: 1, role: "admin", session_version: 0 });
    assert.equal((await session(legacy)).status, 401);
    assert.deepEqual(await mfa.options(passwordOnly.data.pendingToken, null), { approvalRequired: true });
    await assert.rejects(database.query("INSERT INTO admin_mfa_approvals (user_id) VALUES (1)"), { code: "42501" });
    await approve("enroll");
    const token = passwordOnly.data.pendingToken;
    const initial = await mfa.options(token, null);
    const first = key.register(initial.options);
    assert.deepEqual(await mfa.finish(token, null, first), { anotherAuthenticator: true });
    assert.deepEqual(await mfa.finish(token, null, first), { failure: true });
    const next = await mfa.options(token, null);
    assert.deepEqual(await mfa.finish(token, null, key.register(next.options)), { failure: true });
    enrolled = await mfa.finish(token, null, backup.register(next.options));
    assert.ok(enrolled.token);
    assert.equal(enrolled.recoveryCodes.length, 8);
    assert.equal((await session(enrolled.token)).status, 200);
    assert.equal((await pool.query("SELECT password_hash FROM users WHERE id = 1")).rows[0].password_hash, hash);
    const { rows } = await pool.query("SELECT digest FROM admin_mfa_codes WHERE user_id = 1");
    assert.ok(enrolled.recoveryCodes.every(code => rows.some(row => row.digest === digest(code))));
    assert.ok(enrolled.recoveryCodes.every(code => !rows.some(row => row.digest === code)));
  });

  await t.test("the direct Express administrator routes refuse a password-only challenge", async () => {
    const pending = (await signIn()).data.pendingToken;
    const app = require("express")();
    app.use(require("express").json());
    app.use("/api/admin", require("../src/routes/adminRoutes"));
    app.use("/api/auth", require("../src/routes/authRoutes"));
    const server = await new Promise((resolve, reject) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
      listening.once("error", reject);
    });
    try {
      const base = "http://127.0.0.1:" + server.address().port;
      const request = (path, token) => fetch(base + path, { headers: { Authorization: "Bearer " + token } });
      assert.equal((await request("/api/admin/administrators", pending)).status, 401);
      const response = await request("/api/auth/admin-mfa/status", enrolled.token);
      assert.equal(response.status, 200);
      const status = await response.json();
      assert.equal(status.authenticators, 2);
      assert.equal(status.remaining_codes, 8);
      assert.ok(!JSON.stringify(status).includes(enrolled.recoveryCodes[0]));
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  await t.test("invalid origin, expiry, attempt limits and challenge/counter replay deny access", async () => {
    let token = (await signIn()).data.pendingToken;
    process.env.ADMIN_MFA_ORIGIN = "https://other.fixture.example";
    process.env.ADMIN_MFA_RP_ID = "other.fixture.example";
    try {
      assert.deepEqual(await mfa.options(token, null), { failure: true });
    } finally {
      process.env.ADMIN_MFA_ORIGIN = origin;
      process.env.ADMIN_MFA_RP_ID = rp;
    }
    let options = (await mfa.options(token, null)).options;
    for (let count = 0; count < 5; count++) {
      assert.deepEqual(await mfa.finish(token, null, key.assert(options, { site: "https://wrong.fixture.example" })), { failure: true });
    }
    assert.deepEqual(await mfa.finish(token, null, key.assert(options)), { failure: true });
    token = (await signIn()).data.pendingToken;
    options = (await mfa.options(token, null)).options;
    await pool.query("UPDATE admin_mfa_challenges SET expires_at = now() WHERE digest = $1", [digest(token)]);
    assert.deepEqual(await mfa.finish(token, null, key.assert(options)), { failure: true });
    token = (await signIn()).data.pendingToken;
    options = (await mfa.options(token, null)).options;
    const valid = key.assert(options);
    const signedIn = await mfa.finish(token, null, valid);
    assert.equal((await session(signedIn.token)).status, 200);
    assert.deepEqual(await mfa.finish(token, null, valid), { failure: true });
    const replay = (await signIn()).data.pendingToken;
    const fresh = (await mfa.options(replay, null)).options;
    assert.deepEqual(await mfa.finish(replay, null, key.assert(fresh, { previous: true })), { failure: true });
  });

  await t.test("synchronized passkey can authenticate an enrolled Super Admin", async () => {
    const pending = await signIn();
    assert.equal(pending.status, 202);

    const token = pending.data.pendingToken;
    const { options } = await mfa.options(token, null);

    const result = await mfa.finish(token, null, backup.assert(options));

    assert.ok(result.token);
    assert.equal((await session(result.token)).status, 200);
  });

  let refreshed;
  await t.test("sensitive mutations require single-use assertions bound to session and intent", async () => {
    const actor = (await session(enrolled.token)).data;
    const change = { permissions: ["audit.read"], expectedVersion: 0 };
    await assert.rejects(changeAdministrator(actor, "2", change), { code: "ADMIN_STEP_UP_REQUIRED" });
    const start = await mfa.beginStepUp(actor, { action: "admin_change", target: "2", payload: change });
    const { options } = await mfa.options(start.challenge, actor);
    const assertion = key.assert(options);
    assert.deepEqual(await mfa.finish(start.challenge, null, assertion), { failure: true });
    const { proof } = await mfa.finish(start.challenge, actor, assertion);
    await assert.rejects(changeAdministrator(actor, "2", { ...change, permissions: ["users.read"] }, proof),
      { code: "ADMIN_STEP_UP_REQUIRED" });
    await changeAdministrator(actor, "2", change, proof);
    await assert.rejects(changeAdministrator(actor, "2", { ...change, expectedVersion: 1 }, proof),
      { code: "ADMIN_STEP_UP_REQUIRED" });

    const regen = await mfa.beginStepUp(actor, { action: "regenerate_codes" });
    const regenOptions = await mfa.options(regen.challenge, actor);
    const result = await mfa.finish(regen.challenge, actor, key.assert(regenOptions.options));
    refreshed = await mfa.regenerate(actor, result.proof);
    assert.equal((await session(enrolled.token)).status, 401);
    assert.equal((await session(refreshed.token)).status, 200);
    assert.ok(refreshed.recoveryCodes.every(code => !enrolled.recoveryCodes.includes(code)));
    const next = await signIn("delegate@example.test");
    assert.equal(next.status, 202);
    assert.equal(next.data.token, undefined);
    assert.deepEqual(await mfa.options(next.data.pendingToken, null), { approvalRequired: true });
  });

  await t.test("one recovery code provides only operator-authorized replacement and cannot be redeemed twice", async () => {
    const pending = (await signIn()).data.pendingToken;
    assert.deepEqual(await mfa.beginRecovery(pending, refreshed.recoveryCodes[0]), { failure: true });
    await approve("recover");
    const result = await Promise.all([
      mfa.beginRecovery(pending, refreshed.recoveryCodes[0]),
      mfa.beginRecovery(pending, refreshed.recoveryCodes[0]),
    ]);
    const replacement = result.find(item => item.purpose === "recover");
    assert.equal(result.filter(item => item.failure).length, 1);
    assert.equal(replacement.token, undefined);
    assert.equal((await session(replacement.pendingToken)).status, 401);
    const next = authenticator(origin, rp, { synced: true });
    const first = await mfa.options(replacement.pendingToken, null);
    assert.deepEqual(await mfa.finish(replacement.pendingToken, null, next.register(first.options)), { anotherAuthenticator: true });
    const another = authenticator(origin, rp);
    const second = await mfa.options(replacement.pendingToken, null);
    const recovered = await mfa.finish(replacement.pendingToken, null, another.register(second.options));
    assert.equal((await session(recovered.token)).status, 200);
    assert.equal((await session(refreshed.token)).status, 401);
    const audit = JSON.stringify((await pool.query("SELECT * FROM admin_security_events")).rows);
    for (const value of [...recovered.recoveryCodes, recovered.token, replacement.pendingToken, password]) {
      assert.ok(!audit.includes(value));
    }
    await pool.query("UPDATE admin_mfa_sessions SET seen_at = now()-interval '16 minutes' WHERE digest = $1",
      [sessionDigest(verifySession(recovered.token))]);
    assert.equal((await session(recovered.token)).status, 401);
  });
});

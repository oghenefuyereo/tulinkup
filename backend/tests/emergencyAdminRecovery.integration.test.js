"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const { authenticator } = require("./helpers/syntheticWebAuthn");

const socket = process.env.EMERGENCY_TEST_SOCKET;
const databaseName = process.env.EMERGENCY_TEST_DATABASE || "tulinkup_emergency_fresh_test";
const origin = "https://emergency.fixture.example";
const operatorRole = "tulinkup_fixture_emergency";
const otherRole = "tulinkup_fixture_other_operator";
const password = "Synthetic emergency fixture password";

test("independent SQL emergency recovery only restores mandatory MFA enrollment", {
  skip: !socket && "Set EMERGENCY_TEST_SOCKET to a fresh private PostgreSQL fixture",
}, async t => {
  assert.ok(path.isAbsolute(socket));
  const db = new Pool({
    host: socket, port: 55439, database: databaseName,
    user: "messaging_test_admin", ssl: false,
  });
  t.after(() => db.end());
  const { rows: [fixture] } = await db.query("SELECT current_database() AS name, to_regclass('public.users') AS users");
  assert.equal(fixture.name, databaseName);
  assert.equal(fixture.users, null, "Use a fresh disposable fixture");

  await db.query(`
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
  for (const migration of ["011_account_email_security", "017_account_email_ownership", "019_admin_rbac",
    "020_rbac_security", "021_admin_mfa", "022_emergency_admin_recovery", "023_administrator_management"]) {
    const sql = readFileSync(path.join(__dirname, "../migrations", migration + ".sql"), "utf8");
    if (migration.startsWith("022")) {
      await db.query(sql.replace(/COMMIT;\s*$/, "ROLLBACK;"));
      assert.equal((await db.query("SELECT to_regnamespace('tulinkup_emergency') AS installed")).rows[0].installed, null);
    }
    await db.query(sql);
  }
  for (const name of [operatorRole, otherRole]) {
    if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).rowCount) {
      await db.query("CREATE ROLE " + name + " LOGIN");
    }
    await db.query("GRANT tulinkup_emergency_operator TO " + name);
  }
  const originalHash = await bcrypt.hash(password, 4);
  await db.query(`
    INSERT INTO users (id,email,role,password_hash,email_verified_at)
    VALUES (101,'recovery-fixture@example.test','admin',$1,now()),
           (102,'delegated-fixture@example.test','admin',$1,now())
  `, [originalHash]);
  await db.query("INSERT INTO admin_access (user_id,tier) VALUES (101,'super_admin'), (102,'admin')");
  await db.query(`
    INSERT INTO admin_mfa_credentials (credential_id,user_id,user_handle,public_key,signature_count)
    VALUES ('synthetic-old-factor-one',101,'old-fixture-handle',decode('01','hex'),0),
           ('synthetic-old-factor-two',101,'old-fixture-handle',decode('02','hex'),0)
  `);

  async function connectAs(role) {
    assert.ok([operatorRole, otherRole, "tulinkup_backend", "anon"].includes(role));
    const client = await db.connect();
    try {
      await client.query("SET SESSION AUTHORIZATION " + role);
      const release = client.release.bind(client);
      client.release = () => release(true);
      return client;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }
  async function queryAs(role, ...args) {
    const client = await connectAs(role);
    try { return await client.query(...args); } finally { client.release(); }
  }
  const database = {
    connect: () => connectAs("tulinkup_backend"),
    query: (...args) => queryAs("tulinkup_backend", ...args),
  };
  const dbFile = require.resolve("../src/config/db");
  require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, exports: database };
  process.env.JWT_SECRET = "synthetic-emergency-integration-secret";
  process.env.ADMIN_MFA_ORIGIN = origin;
  process.env.ADMIN_MFA_RP_ID = "emergency.fixture.example";
  process.env.ADMIN_INVITATIONS_ENABLED = "false";
  process.env.EMAIL_VERIFICATION_REQUIRED = "false";

  const { issueAdminSession } = require("../src/services/adminMfaState");
  const { login } = require("../src/controllers/authController");
  const { authenticate } = require("../src/middleware/authMiddleware");
  const mfa = require("../src/services/adminMfaService");
  const readUser = async () => (await db.query("SELECT * FROM users WHERE id = 101")).rows[0];
  const prior = await readUser();
  const oldToken = await issueAdminSession(db, prior);

  function call(handler, body = {}, token) {
    return new Promise((resolve, reject) => {
      const req = { body, ip: "synthetic-emergency-fixture", headers: token ? { authorization: "Bearer " + token } : {} };
      const res = { statusCode: 200, set() {}, status(code) { this.statusCode = code; return this; },
        json(data) { resolve({ status: this.statusCode, data }); } };
      Promise.resolve(handler(req, res, () => res.json(req.user))).catch(reject);
    });
  }

  async function kit(target = 101) {
    const id = randomUUID();
    const proof = randomBytes(32).toString("hex");
    const hash = createHash("sha256").update(proof).digest();
    const { rows } = await db.query(
      "SELECT tulinkup_emergency.provision_credential($1,$2,$3,now()+interval '30 days') AS done",
      [id, target, hash]
    );
    return { id, proof, created: rows[0].done };
  }

  async function authorize(credential, { replace = false, version, login = operatorRole, incident = randomUUID() } = {}) {
    const { rows } = await db.query("SELECT tulinkup_emergency.authorize_recovery($1,$2,$3,$4,$5) AS done",
      [incident, credential.id, version ?? (await readUser()).session_version, login, replace]);
    return { incident, authorized: rows[0].done };
  }
  const open = async (incident, proof, role = operatorRole) =>
    (await queryAs(role, "SELECT tulinkup_emergency.open_recovery($1,$2) AS done", [incident, proof])).rows[0].done;
  const restore = async (incident, verifier = null) =>
    (await queryAs(operatorRole, "SELECT tulinkup_emergency.restore_enrollment($1,$2) AS done", [incident, verifier])).rows[0].done;
  const revoke = async incident =>
    (await db.query("SELECT tulinkup_emergency.revoke_recovery($1) AS done", [incident])).rows[0].done;

  async function enroll(pending) {
    const first = await mfa.options(pending, null);
    assert.equal(first.registering, true);
    const key = authenticator(origin, "emergency.fixture.example");
    assert.deepEqual(await mfa.finish(pending, null, key.register(first.options)), { anotherAuthenticator: true });
    const second = await mfa.options(pending, null);
    const backup = authenticator(origin, "emergency.fixture.example");
    return mfa.finish(pending, null, backup.register(second.options));
  }

  let primaryKit, primaryIncident, currentToken, rotatedPassword;
  await t.test("runtime roles cannot provision or open recovery, change tiers, or remove a Super Admin factor", async () => {
    assert.equal((await kit(102)).created, false);
    assert.equal((await call(authenticate, {}, oldToken)).status, 200);
    primaryKit = await kit();
    assert.equal(primaryKit.created, true);
    await assert.rejects(queryAs(operatorRole, "SELECT * FROM tulinkup_emergency.credentials"), { code: "42501" });
    await assert.rejects(queryAs(operatorRole, "SELECT tulinkup_emergency.authorize_recovery(NULL,NULL,NULL,NULL,NULL)"),
      { code: "42501" });
    await assert.rejects(open(randomUUID(), primaryKit.proof, "tulinkup_backend"), { code: "42501" });
    await assert.rejects(open(randomUUID(), primaryKit.proof, "anon"), { code: "42501" });
    await assert.rejects(database.query("DELETE FROM admin_mfa_credentials WHERE credential_id = 'synthetic-old-factor-one'"),
      { code: "23514" });
    await assert.rejects(db.query("UPDATE admin_access SET tier = 'admin' WHERE user_id = 101"), /emergency recovery anchor/);
    await assert.rejects(db.query("DELETE FROM admin_access WHERE user_id = 101"), { code: "23503" });
    await assert.rejects(db.query("UPDATE users SET account_status = 'suspended', session_version = session_version+1 WHERE id = 101"),
      /final active Super Admin/);
    assert.equal((await authorize(primaryKit, { login: "tulinkup_backend" })).authorized, false);
    assert.equal((await authorize(primaryKit, { version: prior.session_version + 1 })).authorized, false);
  });

  await t.test("expired and unproven incidents cannot establish operator access", async () => {
    const expired = await authorize(primaryKit);
    assert.equal(expired.authorized, true);
    await db.query("UPDATE tulinkup_emergency.incidents SET expires_at = now() WHERE id = $1", [expired.incident]);
    assert.equal(await open(expired.incident, primaryKit.proof), false);
    assert.equal((await db.query("SELECT tulinkup_emergency.expire_recoveries() AS count")).rows[0].count, 1);
    const valid = await authorize(primaryKit);
    assert.equal(valid.authorized, true);
    primaryIncident = valid.incident;
    assert.equal(await restore(primaryIncident), false);
    assert.equal(await open(primaryIncident, primaryKit.proof, otherRole), false);
    assert.equal(await open(primaryIncident, randomBytes(32).toString("hex")), false);
    assert.equal((await readUser()).session_version, prior.session_version);
    assert.equal((await call(authenticate, {}, oldToken)).status, 200);
  });

  await t.test("concurrent open consumes one credential and atomically quarantines authentication", async () => {
    const outcomes = await Promise.all([open(primaryIncident, primaryKit.proof), open(primaryIncident, primaryKit.proof)]);
    assert.deepEqual(outcomes.sort(), [false, true]);
    assert.equal((await call(authenticate, {}, oldToken)).status, 401);
    const contained = await readUser();
    assert.equal(contained.session_version, prior.session_version + 1);
    assert.equal(contained.password_hash, originalHash);
    assert.equal(contained.role, "admin");
    const counts = await db.query(`
      SELECT (SELECT count(*)::int FROM admin_mfa_sessions WHERE user_id = 101) AS sessions,
             (SELECT count(*)::int FROM admin_mfa_credentials WHERE user_id = 101) AS factors
    `);
    assert.deepEqual(counts.rows[0], { sessions: 0, factors: 0 });
    const retainedPassword = await call(login, { email: contained.email, password });
    assert.equal(retainedPassword.status, 202);
    assert.deepEqual(await mfa.options(retainedPassword.data.pendingToken, null), { approvalRequired: true });
    assert.equal((await authorize(primaryKit)).authorized, false);
  });

  await t.test("restoration preserves password and tier until verified MFA enrollment closes the incident", async () => {
    assert.equal(await restore(primaryIncident, await bcrypt.hash("Synthetic unapproved replacement", 12)), false);
    assert.equal(await restore(primaryIncident), true);
    assert.equal(await restore(primaryIncident), false);
    const restored = await readUser();
    assert.equal(restored.password_hash, originalHash);
    assert.deepEqual(restored.email_verified_at, prior.email_verified_at);
    assert.equal((await db.query("SELECT tier FROM admin_access WHERE user_id = 101")).rows[0].tier, "super_admin");
    const pending = await call(login, { email: restored.email, password });
    assert.equal(pending.status, 202);
    assert.equal((await call(authenticate, {}, pending.data.pendingToken)).status, 401);
    const completed = await enroll(pending.data.pendingToken);
    currentToken = completed.token;
    assert.equal((await call(authenticate, {}, currentToken)).status, 200);
    assert.equal((await db.query("SELECT state FROM tulinkup_emergency.incidents WHERE id = $1", [primaryIncident])).rows[0].state, "closed");
    const events = (await queryAs(operatorRole, "SELECT event_name FROM tulinkup_emergency.my_events($1)", [primaryIncident])).rows;
    for (const event of ["authorized","opened","sessions_revoked","factors_removed","enrollment_authorized","enrollment_completed","closed"]) {
      assert.ok(events.some(row => row.event_name === event));
    }
    assert.equal((await queryAs(otherRole, "SELECT * FROM tulinkup_emergency.my_events($1)", [primaryIncident])).rowCount, 0);
  });

  await t.test("credential revocation cancels unused replacement approval and keeps the target quarantined", async () => {
    const second = await kit();
    const next = await authorize(second);
    assert.equal(await open(next.incident, second.proof), true);
    assert.equal((await call(authenticate, {}, currentToken)).status, 401);
    assert.equal(await restore(next.incident), true);
    const pending = await call(login, { email: prior.email, password });
    assert.equal((await mfa.options(pending.data.pendingToken, null)).registering, true);
    assert.equal((await db.query("SELECT tulinkup_emergency.revoke_credential($1) AS done", [second.id])).rows[0].done, true);
    assert.deepEqual(await mfa.options(pending.data.pendingToken, null), { failure: true });
    assert.equal(await restore(next.incident), false);
    assert.equal(await revoke(next.incident), false);
  });

  await t.test("open recovery expires and an explicit close terminates unused enrollment", async () => {
    const expiring = await kit();
    const expired = await authorize(expiring);
    assert.equal(await open(expired.incident, expiring.proof), true);
    await db.query("UPDATE tulinkup_emergency.incidents SET expires_at = now() WHERE id = $1", [expired.incident]);
    assert.equal(await restore(expired.incident), false);
    assert.equal((await db.query("SELECT tulinkup_emergency.expire_recoveries() AS count")).rows[0].count, 1);
    const closing = await kit();
    const next = await authorize(closing);
    assert.equal(await open(next.incident, closing.proof), true);
    assert.equal(await restore(next.incident), true);
    const pending = await call(login, { email: prior.email, password });
    assert.equal((await queryAs(operatorRole, "SELECT tulinkup_emergency.close_recovery($1) AS done", [next.incident])).rows[0].done, true);
    assert.deepEqual(await mfa.options(pending.data.pendingToken, null), { failure: true });
    assert.equal(await restore(next.incident), false);
  });

  await t.test("an independently authorized replacement restores a suspended Super Admin without bypassing MFA", async () => {
    await db.query(`
      INSERT INTO users (id,email,role,password_hash,email_verified_at)
      VALUES (103,'alternate-fixture@example.test','admin',$1,now());
    `, [originalHash]);
    await db.query("INSERT INTO admin_access (user_id,tier) VALUES (103,'super_admin')");
    await db.query("UPDATE users SET account_status = 'suspended', session_version = session_version+1 WHERE id = 101");
    const third = await kit();
    const next = await authorize(third, { replace: true });
    assert.equal(next.authorized, true);
    assert.equal(await open(next.incident, third.proof), true);
    assert.equal(await restore(next.incident), false);
    assert.equal(await restore(next.incident, "invalid-fixture-verifier"), false);
    rotatedPassword = "Synthetic rotated emergency fixture password";
    assert.equal(await restore(next.incident, await bcrypt.hash(rotatedPassword, 12)), true);
    assert.equal((await readUser()).account_status, "active");
    assert.equal((await call(login, { email: prior.email, password })).status, 401);
    const pending = await call(login, { email: prior.email, password: rotatedPassword });
    assert.equal(pending.status, 202);
    assert.equal(pending.data.token, undefined);
    const completed = await enroll(pending.data.pendingToken);
    assert.equal((await call(authenticate, {}, completed.token)).data.adminAccess.tier, "super_admin");
    assert.equal((await queryAs(operatorRole, "SELECT tulinkup_emergency.close_recovery($1) AS done", [next.incident])).rows[0].done, false);
    const audit = JSON.stringify((await db.query("SELECT * FROM tulinkup_emergency.events")).rows);
    for (const secret of [password, rotatedPassword, third.proof, primaryKit.proof, originalHash, completed.token]) {
      assert.ok(!audit.includes(secret));
    }
    assert.match(audit, /password_replaced/);
    assert.match(audit, /status_restored/);
  });
});

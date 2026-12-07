"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { randomBytes, createHash } = require("node:crypto");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const { authenticator } = require("./helpers/syntheticWebAuthn");
const jwt = require("jsonwebtoken");

const socket = process.env.RBAC_TEST_SOCKET;
const databaseName = process.env.RBAC_TEST_DATABASE || "tulinkup_rbac_fresh_test";
const fingerprint = value => createHash("sha256").update(value).digest("hex");
const scope = "http://localhost:3000";
const password = "Synthetic administrator password";
const secret = "synthetic-rbac-session-key";

test("RBAC migration, invitation lifecycle, transactional revocation and Super Admin recovery", {
  skip: !socket && "Set RBAC_TEST_SOCKET to the private disposable PostgreSQL fixture",
}, async t => {
  assert.ok(path.isAbsolute(socket));
  const db = new Pool({
    host: socket, port: 55439, database: databaseName, user: "messaging_test_admin", ssl: false,
  });
  t.after(() => db.end());
  process.env.EMAIL_VERIFICATION_REQUIRED = "false";
  process.env.ADMIN_INVITATIONS_ENABLED = "true";
  process.env.NODE_ENV = "test";
  process.env.ALLOW_LOCAL_DATABASE_WITHOUT_TLS = "true";
  // The database module is mocked to use the Unix socket throughout this test.
  process.env.DATABASE_URL = "postgresql://127.0.0.1:1/unreachable_synthetic_endpoint";
  process.env.ADMIN_INVITATION_LOCAL_OUTBOX = "/unused/synthetic-test-outbox";
  process.env.ACCOUNT_EMAIL_ENABLED = "true";
  process.env.EMAIL_ENABLED = "true";
  process.env.ACCOUNT_EMAIL_KEY = randomBytes(32).toString("hex");
  process.env.FRONTEND_URL = scope;
  process.env.ADMIN_MFA_ORIGIN = scope;
  process.env.ADMIN_MFA_RP_ID = new URL(scope).hostname;
  process.env.JWT_SECRET = secret;

  function mock(name, exports) {
    const filename = require.resolve(name);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
  }

  const deliveries = [];
  let simulateDeliveryFailure;
  mock("../src/services/emailService", {
    async sendEmail(message) {
      if (simulateDeliveryFailure) throw new Error("Synthetic mail transport is unavailable");
      deliveries.push(message);
      return { sent: true };
    },
  });
  async function connect() {
    const client = await db.connect();
    try {
      await client.query("SET ROLE tulinkup_backend");
      const release = client.release.bind(client);
      client.release = () => release(true);
      return client;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }
  let beforeMfaSessionCheck;
  const applicationDb = {
    connect,
    async query(...args) {
      if (beforeMfaSessionCheck && args[0].trimStart().startsWith("UPDATE public.admin_mfa_sessions")) {
        const hook = beforeMfaSessionCheck;
        beforeMfaSessionCheck = undefined;
        await hook();
      }
      const client = await connect();
      try { return await client.query(...args); } finally { client.release(); }
    },
  };
  mock("../src/config/db", applicationDb);

  const service = require("../src/services/adminManagementService");
  const { verifyAdminActor } = require("../src/services/adminPermissions");
  const { login } = require("../src/controllers/authController");
  const { authenticate } = require("../src/middleware/authMiddleware");
  const { issueSession, verifySession, sessionDigest } = require("../src/services/authSessionService");
  const { logout } = require("../src/controllers/logoutController");
  const { consumeReset } = require("../src/services/accountEmailService");
  const { rows: [fixture] } = await db.query(
    "SELECT current_database() AS name, to_regclass('public.users') AS users"
  );
  assert.equal(fixture.name, databaseName);
  assert.equal(fixture.users, null, "Use a new disposable database");
  await db.query(`
    CREATE TABLE public.users (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email text NOT NULL UNIQUE,
      full_name text NOT NULL, password_hash text NOT NULL, role text NOT NULL,
      account_status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.oauth_accounts (
      user_id bigint NOT NULL REFERENCES public.users(id),
      provider text NOT NULL, provider_user_id text NOT NULL,
      UNIQUE (provider, provider_user_id)
    );
    GRANT SELECT, UPDATE, INSERT ON public.users TO tulinkup_backend;
    GRANT SELECT ON public.oauth_accounts TO tulinkup_backend;
  `);
  const migrations = ["011_account_email_security.sql", "017_account_email_ownership.sql", "019_admin_rbac.sql", "020_rbac_security.sql", "021_admin_mfa.sql", "022_emergency_admin_recovery.sql", "023_administrator_management.sql"];
  for (const file of migrations) {
    if (file === "019_admin_rbac.sql") {
      const separate = await db.connect();
      try {
        const hardening = readFileSync(path.join(__dirname, "../migrations", "020_rbac_security.sql"), "utf8");
        await assert.rejects(separate.query(hardening), /requires migrations 017 and 019/);
        await separate.query("ROLLBACK");
        assert.equal((await separate.query("SELECT to_regclass('public.revoked_auth_sessions') AS relation")).rows[0].relation, null);
      } finally { separate.release(); }
    }
    const migration = readFileSync(path.join(__dirname, "../migrations", file), "utf8");
    if (file.startsWith("023")) {
      const client = await db.connect();
      try {
        await client.query(migration.replace(/COMMIT;\s*$/, ""));
        assert.ok((await client.query("SELECT to_regclass('public.administrator_roles') AS roles")).rows[0].roles);
        await client.query("ROLLBACK");
        assert.equal((await client.query("SELECT to_regclass('public.administrator_roles') AS roles")).rows[0].roles, null);
      } finally { client.release(true); }
    }
    await db.query(migration);
  }

  async function seed(email, role, verified) {
    return (await db.query(`
      INSERT INTO users (email, role, full_name, password_hash, email_verified_at)
      VALUES ($1,$2,'Synthetic account',$3,CASE WHEN $4::boolean THEN now() END) RETURNING *
    `, [email, role, await bcrypt.hash(password, 4), verified])).rows[0];
  }
  const primary = await seed("primary@example.test", "admin", true);
  const existing = await seed("existing@example.test", "student", true);
  const unverified = await seed("unverified@example.test", "admin", false);
  const originVersion = primary.session_version;
  const bootstrapSql = readFileSync(path.join(__dirname, "../scripts/bootstrapInitialSuperAdmin.sql"), "utf8");

  async function bootstrap(user, version) {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(bootstrapSql);
      const result = await client.query("SELECT pg_temp.bootstrap_initial_super_admin($1,$2) AS version", [user.id, version]);
      await client.query("COMMIT");
      return result.rows[0].version;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(true); }
  }

  function call(handler, body = {}, token, user) {
    return new Promise((resolve, reject) => {
      const req = { headers: token ? { authorization: "Bearer " + token } : {}, body, user };
      const res = {
        statusCode: 200,
        set() {},
        status(code) { this.statusCode = code; return this; },
        json(data) { resolve({ status: this.statusCode, data }); },
        end() { resolve({ status: this.statusCode }); },
      };
      Promise.resolve(handler(req, res, () => res.json(req.user))).catch(reject);
    });
  }
  const { issueAdminSession, intentDigest, digest } = require("../src/services/adminMfaState");
  const session = (user, version = user.session_version, role = user.role) => {
    const record = { id: user.id, role, session_version: version };
    return role === "admin" ? issueAdminSession(db, record) : issueSession(record);
  };
  const actor = async (user, sessionVersion = user.session_version) => ({
    userId: user.id, sessionVersion, sessionDigest: sessionDigest(verifySession(await session(user, sessionVersion))),
  });
  async function proofFor(subject, action, target, body) {
    const proof = randomBytes(32).toString("hex");
    await db.query(`
      INSERT INTO admin_mfa_step_up (digest, session_digest, intent_digest, expires_at)
      VALUES ($1,$2,$3,now()+interval '1 minute')
    `, [digest(proof), subject.sessionDigest, intentDigest(action, target, body)]);
    return proof;
  }
  async function invite(subject, body) {
    return service.invite(subject, body, await proofFor(subject, "admin_invite", null, body));
  }
  async function revokeInvite(subject, id) {
    return service.revokeInvite(subject, id, await proofFor(subject, "admin_invite_revoke", id));
  }
  async function changeAdministrator(subject, id, body) {
    return service.changeAdministrator(subject, id, body, await proofFor(subject, "admin_change", id, body));
  }
  const tokenFrom = () => /#token=([a-f0-9]{64})/.exec(deliveries.at(-1)?.text)?.[1];
  const acceptedUser = async email =>
    (await db.query("SELECT * FROM users WHERE email = $1", [email])).rows[0];

  await t.test("bootstrap preserves the verified existing credential, revokes prior sessions and rejects other roles", async () => {
    assert.equal((await call(login, { email: primary.email, password })).status, 401);
    await assert.rejects(bootstrap(existing, existing.session_version), /bootstrap state changed/);
    await assert.rejects(bootstrap(unverified, unverified.session_version), /bootstrap state changed/);
    await assert.rejects(bootstrap(primary, originVersion + 1), /bootstrap state changed/);
    primary.session_version = await bootstrap(primary, originVersion);
    assert.equal(primary.session_version, originVersion + 1);
    const after = await acceptedUser(primary.email);
    assert.equal(after.password_hash, primary.password_hash);
    assert.deepEqual(after.email_verified_at, primary.email_verified_at);
    await assert.rejects(bootstrap(primary, primary.session_version), /already initialized/);
    assert.equal((await call(authenticate, {}, await session(primary, originVersion))).status, 401);
    const signedIn = await call(login, { email: primary.email, password });
    assert.equal(signedIn.status, 202);
    assert.equal(signedIn.data.token, undefined);
    const verified = await session(primary);
    assert.throws(() => jwt.verify(verified, secret), /invalid signature/);
    const oldEncoding = jwt.sign({ userId: primary.id, role: "admin", sessionVersion: primary.session_version }, secret, { expiresIn: "1h" });
    assert.equal((await call(authenticate, {}, oldEncoding)).status, 401);
    assert.equal((await call(authenticate, {}, verified)).data.adminAccess.tier, "super_admin");
    assert.equal((await call(login, { email: existing.email, password })).status, 200);
    assert.equal((await call(authenticate, {}, await session(existing))).data.role, "student");
  });

  let manager;
  await t.test("only Super Admins issue invites and a valid mailbox proof creates one administrator", async () => {
    const email = "new-admin@example.test";
    const input = { email, fullName: "Invited Staff", tier: "admin", permissions: ["bookings.read"] };
    process.env.ADMIN_INVITATIONS_ENABLED = "false";
    try {
      await assert.rejects(invite(await actor(primary), input), { statusCode: 503 });
      await assert.rejects(service.acceptInvite({}), { statusCode: 503 });
    } finally {
      process.env.ADMIN_INVITATIONS_ENABLED = "true";
    }
    const disposableAddress = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgresql://hosted.example.test/synthetic";
    try {
      assert.equal(service.invitationsEnabled(), false);
      await assert.rejects(invite(await actor(primary), input), { statusCode: 503 });
    } finally {
      process.env.DATABASE_URL = disposableAddress;
    }
    await assert.rejects(invite(await actor(existing), input), { statusCode: 403 });
    await assert.rejects(invite(await actor(primary), { ...input, permissions: ["super_admin"] }), { statusCode: 400 });
    await assert.rejects(invite(await actor(primary), { ...input, tier: "super_admin", permissions: [] }), { statusCode: 400 });
    await assert.rejects(applicationDb.query("UPDATE admin_access SET permissions = '{}' WHERE user_id = $1", [primary.id]), { code: "42501" });
    await assert.rejects(applicationDb.query("INSERT INTO admin_access(user_id,tier) VALUES ($1,'super_admin')", [unverified.id]), { code: "42501" });
    await assert.rejects(invite(await actor(primary), { ...input, email: "Existing@EXAMPLE.test" }), { statusCode: 409 });
    await invite(await actor(primary), input);
    const token = tokenFrom();
    assert.equal(deliveries.at(-1).to, email);
    const listing = await service.list(await actor(primary));
    assert.ok(!JSON.stringify(listing).includes(token));
    assert.ok(!JSON.stringify(listing).includes(fingerprint(token)));
    assert.deepEqual((await db.query("SELECT token_hash FROM admin_invitations WHERE email = $1", [email])).rows,
      [{ token_hash: fingerprint(token) }]);
    await assert.rejects(invite(await actor(primary), input), { statusCode: 409 });
    await assert.rejects(service.acceptInvite({ token: "f".repeat(64), fullName: "Fixture", password }), { statusCode: 400 });
    assert.equal(await acceptedUser(email), undefined);
    const acceptance = { token, fullName: "Submitted name is ignored", password };
    await assert.rejects(service.acceptInvite({ ...acceptance, email: "other@example.test", tier: "super_admin" }), { statusCode: 400 });
    const attempts = await Promise.allSettled([service.acceptInvite(acceptance), service.acceptInvite(acceptance)]);
    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    manager = await acceptedUser(email);
    assert.equal(manager.role, "admin");
    const pendingInvitee = await call(login, { email: manager.email, password });
    assert.equal(pendingInvitee.status, 202);
    assert.equal(pendingInvitee.data.token, undefined);
    assert.equal((await call(authenticate, {}, pendingInvitee.data.pendingToken)).status, 401);
    assert.ok(manager.email_verified_at);
    const authenticated = await call(authenticate, {}, await session(manager));
    assert.deepEqual(authenticated.data.adminAccess, { tier: "admin", permissions: ["bookings.read"] });
    assert.equal(manager.full_name, "Invited Staff");
    assert.equal(await acceptedUser("other@example.test"), undefined);
    await assert.rejects(invite(await actor(manager), { ...input, email: "second@example.test" }), { statusCode: 403 });
    await assert.rejects(service.acceptInvite(acceptance), { statusCode: 400 });
  });

  await t.test("revoked, expired, failed-delivery and reservation-conflict invitations cannot create accounts", async () => {
    for (const suffix of ["revoked", "expired", "failed", "conflict"]) {
      const email = suffix + "@example.test";
      const input = { email, fullName: "Invited Staff", tier: "admin", permissions: [] };
      if (suffix === "failed") {
        simulateDeliveryFailure = true;
        await assert.rejects(invite(await actor(primary), input), { statusCode: 503 });
        simulateDeliveryFailure = false;
        const { invitations } = await service.list(await actor(primary));
        await revokeInvite(await actor(primary), invitations.find(invitation => invitation.email === email).id);
        assert.equal(await acceptedUser(email), undefined);
        continue;
      }
      await invite(await actor(primary), input);
      if (suffix === "revoked") {
        const { invitations } = await service.list(await actor(primary));
        await revokeInvite(await actor(primary), invitations.find(invitation => invitation.email === email).id);
      } else if (suffix === "expired") {
        await db.query("UPDATE admin_invitations SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE email = $1", [email]);
      } else {
        await assert.rejects(seed(email.toUpperCase(), "student", true), { constraint: "administrator_mailbox_reserved" });
        const { invitations } = await service.list(await actor(primary));
        await revokeInvite(await actor(primary), invitations.find(invitation => invitation.email === email).id);
      }
      await assert.rejects(service.acceptInvite({ token: tokenFrom(), fullName: "Fixture", password }), { statusCode: 400 });
      assert.equal(await acceptedUser(email), undefined);
    }
  });

  await t.test("role management is step-up bound, concurrent and revokes stale sessions", async () => {
    async function changeRole(subject, operation, id, body) {
      return service.manageRole(subject, id, body,
        await proofFor(subject, "admin_role_" + operation, id, body), operation);
    }
    async function staff(subject, target, body) {
      return service.manageStaff(subject, target, body, await proofFor(subject, "admin_staff", target, body));
    }

    const supervisor = await actor(primary);
    const registration = { name: "Synthetic Scheduling", permissions: ["classes.read"] };
    await assert.rejects(service.manageRole(supervisor, null, registration, undefined, "create"), { code: "ADMIN_STEP_UP_REQUIRED" });
    await assert.rejects(changeRole(await actor(manager), "create", null, registration), { statusCode: 403 });
    await assert.rejects(changeRole(supervisor, "create", null, { ...registration, permissions: ["*"] }), { statusCode: 400 });
    await changeRole(supervisor, "create", null, registration);
    const { roles } = await service.list(supervisor);
    const custom = roles.find(role => role.name === registration.name);
    const predefined = roles.find(role => role.name === "Learning Operations Administrator");
    await assert.rejects(changeRole(supervisor, "update", predefined.id, { ...registration, expectedVersion: 0 }), { statusCode: 409 });
    await assert.rejects(applicationDb.query("INSERT INTO administrator_role_memberships(user_id,role_id) VALUES ($1,$2)", [primary.id, custom.id]), { code: "42501" });

    const previous = await session(manager);
    await assert.rejects(staff(supervisor, primary.id, { operation: "assign", roleIds: [custom.id], expectedVersion: primary.session_version }), { statusCode: 403 });
    await staff(supervisor, manager.id, { operation: "assign", roleIds: [custom.id, predefined.id], roleVersions: { [custom.id]: 0, [predefined.id]: 0 }, expectedVersion: manager.session_version });
    assert.equal((await call(authenticate, {}, previous)).status, 401);
    manager = await acceptedUser(manager.email);
    const reissued = await session(manager);
    assert.deepEqual((await call(authenticate, {}, reissued)).data.adminAccess.permissions, ["bookings.read", "classes.read"]);
    await assert.rejects(changeRole(supervisor, "retire", custom.id, { expectedVersion: custom.version }), { statusCode: 409 });

    const inviteEmail = "role-revision@example.test";
    await invite(supervisor, { email: inviteEmail, fullName: "Role revision fixture", tier: "admin", permissions: [], roleIds: [custom.id], roleVersions: { [custom.id]: custom.version } });
    const token = tokenFrom();
    const pending = (await service.list(supervisor)).invitations.find(item => item.email === inviteEmail);
    assert.equal(pending.status, "pending");
    const revision = { ...registration, expectedVersion: custom.version, permissions: ["audit.read"] };
    const update = await Promise.allSettled([
      changeRole(await actor(primary), "update", custom.id, revision),
      changeRole(await actor(primary), "update", custom.id, revision),
    ]);
    assert.equal(update.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(update.find(result => result.status === "rejected").reason.statusCode, 409);
    assert.equal((await call(authenticate, {}, reissued)).status, 401);
    await assert.rejects(service.acceptInvite({ token, password }), { statusCode: 400 });
    assert.equal((await service.list(supervisor)).invitations.find(item => item.id === pending.id).status, "revoked");
    manager = await acceptedUser(manager.email);
    const audit = await service.listSecurityEvents(supervisor);
    assert.ok(audit.events.some(event => event.administrator_role_id === custom.id && event.action === "administrator_role_updated"));
    assert.deepEqual((await call(authenticate, {}, await session(manager))).data.adminAccess.permissions, ["audit.read", "bookings.read", "classes.read"]);

    const beforeRevoke = await session(manager);
    await staff(supervisor, manager.id, { operation: "revoke_sessions", expectedVersion: manager.session_version });
    assert.equal((await call(authenticate, {}, beforeRevoke)).status, 401);
    manager = await acceptedUser(manager.email);
    await staff(supervisor, manager.id, { operation: "revoke_access", expectedVersion: manager.session_version });
    manager = await acceptedUser(manager.email);
    assert.equal(manager.account_status, "suspended");
    assert.equal((await call(login, { email: manager.email, password })).status, 403);
    await changeAdministrator(supervisor, manager.id, { expectedVersion: manager.session_version, status: "active" });
    manager = await acceptedUser(manager.email);
    assert.deepEqual((await call(authenticate, {}, await session(manager))).data.adminAccess.permissions, []);
    await changeRole(supervisor, "retire", custom.id, { expectedVersion: custom.version + 1 });
    await changeAdministrator(supervisor, manager.id, { expectedVersion: manager.session_version, permissions: ["bookings.read"] });
    manager = await acceptedUser(manager.email);
  });

  await t.test("resend rotates the bearer and onboarding needs separate Super Admin approval and real MFA", async () => {
    const mfa = require("../src/services/adminMfaService");
    const subject = await actor(primary);
    const email = "onboarding@example.test";
    const { roles } = await service.list(subject);
    const reviewer = roles.find(role => role.name === "Audit Reviewer");
    const input = { email, fullName: "Onboarding Fixture", tier: "admin", permissions: [], roleIds: [reviewer.id], roleVersions: { [reviewer.id]: reviewer.version } };
    await invite(subject, input);
    const firstToken = tokenFrom();
    const pending = (await service.list(subject)).invitations.find(item => item.email === email);
    assert.equal(pending.delivery_status, "delivered");
    const proof = await proofFor(subject, "admin_invite_resend", pending.id);
    await service.invite(subject, null, proof, pending.id);
    const newToken = tokenFrom();
    assert.notEqual(newToken, firstToken);
    await assert.rejects(service.acceptInvite({ token: firstToken, password }), { statusCode: 400 });
    await assert.rejects(service.invite(subject, null, proof, pending.id), { code: "ADMIN_STEP_UP_REQUIRED" });
    await service.acceptInvite({ token: newToken, password });
    const staff = await acceptedUser(email);
    const staleSignIn = (await call(login, { email, password })).data.pendingToken;
    const staleReference = (await mfa.options(staleSignIn, null)).enrollmentReference;
    const pendingSignIn = (await call(login, { email, password })).data.pendingToken;
    assert.equal((await call(authenticate, {}, pendingSignIn)).status, 401);
    const approvalStatus = await mfa.options(pendingSignIn, null);
    assert.equal(approvalStatus.approvalRequired, true);
    assert.match(approvalStatus.enrollmentReference, /^[a-f0-9]{16}$/);
    const operation = { operation: "approve_mfa", expectedVersion: staff.session_version,
      enrollmentReference: approvalStatus.enrollmentReference };
    const wrongChallenge = { ...operation, enrollmentReference: staleReference };
    await assert.rejects(service.manageStaff(subject, staff.id, wrongChallenge,
      await proofFor(subject, "admin_staff", staff.id, wrongChallenge)), { statusCode: 409 });
    await assert.rejects(service.manageStaff(subject, staff.id, operation), { code: "ADMIN_STEP_UP_REQUIRED" });
    await service.manageStaff(subject, staff.id, operation, await proofFor(subject, "admin_staff", staff.id, operation));
    const { options } = await mfa.options(pendingSignIn, null);
    const key = authenticator(scope, new URL(scope).hostname);
    const { token } = await mfa.finish(pendingSignIn, null, key.register(options));
    assert.ok(token);
    assert.deepEqual((await call(authenticate, {}, token)).data.adminAccess.permissions, ["audit.read"]);
    await assert.rejects(service.manageStaff(subject, staff.id, { ...operation, expectedVersion: staff.session_version + 1 },
      await proofFor(subject, "admin_staff", staff.id, { ...operation, expectedVersion: staff.session_version + 1 })), { statusCode: 409 });
    assert.equal((await service.list(subject)).invitations.find(item => item.id === pending.id).status, "accepted");
    const app = require("express")();
    app.use(require("express").json());
    app.use("/api/admin", require("../src/routes/adminRoutes"));
    const server = await new Promise(resolve => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });
    try {
      const base = "http://127.0.0.1:" + server.address().port + "/api/admin";
      const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
      assert.equal((await fetch(base + "/security-events", { headers })).status, 200);
      for (const route of ["/bookings", "/administrators", "/background-verifications"]) {
        assert.equal((await fetch(base + route, { headers })).status, 403);
      }
      assert.equal((await fetch(base + "/administrator-roles", { method: "POST", headers, body: "{}" })).status, 403);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }

  });

  await t.test("permission and status changes enforce the actor, prevent self-promotion and revoke old sessions", async () => {
    const change = { expectedVersion: manager.session_version, permissions: ["reports.read"] };
    await assert.rejects(changeAdministrator(await actor(manager), primary.id, change), { statusCode: 403 });
    await assert.rejects(changeAdministrator(await actor(primary), primary.id, { expectedVersion: primary.session_version, status: "suspended" }), { statusCode: 403 });
    await assert.rejects(changeAdministrator(await actor(primary), manager.id, { ...change, tier: "super_admin" }), { statusCode: 400 });
    const previous = await session(manager);
    const supervisor = await actor(primary);
    beforeMfaSessionCheck = () => changeAdministrator(supervisor, manager.id, change);
    try {
      const inFlight = await call(authenticate, {}, previous);
      assert.equal(beforeMfaSessionCheck, undefined, "Permission change must commit before MFA validation");
      assert.equal(inFlight.status, 401, "A stale permission snapshot cannot authorize a request after revocation");
    } finally {
      beforeMfaSessionCheck = undefined;
    }
    await assert.rejects(verifyAdminActor(applicationDb, await actor(manager), "bookings.read"), { statusCode: 403 });
    await assert.rejects(changeAdministrator(await actor(primary), manager.id, change), { statusCode: 409 });
    assert.equal((await call(authenticate, {}, previous)).status, 401);
    manager = await acceptedUser(manager.email);
    assert.deepEqual((await call(authenticate, {}, await session(manager))).data.adminAccess.permissions, ["reports.read"]);
    const beforeSuspension = await session(manager);
    await changeAdministrator(await actor(primary), manager.id, { expectedVersion: manager.session_version, status: "suspended" });
    assert.equal((await call(authenticate, {}, beforeSuspension)).status, 403);
    manager = await acceptedUser(manager.email);
    await changeAdministrator(await actor(primary), manager.id, { expectedVersion: manager.session_version, status: "active" });
    assert.equal((await call(authenticate, {}, beforeSuspension)).status, 401);
    manager = await acceptedUser(manager.email);
    assert.equal((await call(authenticate, {}, await session(manager))).status, 200);
  });

  await t.test("audit failure rolls back the grant and session version", async () => {
    await db.query(`
      CREATE FUNCTION public.fixture_reject_permission_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic audit rejection'; END $$;
      CREATE TRIGGER fixture_reject_permission_audit BEFORE INSERT ON public.admin_security_events
      FOR EACH ROW WHEN (NEW.action = 'permissions_changed') EXECUTE FUNCTION public.fixture_reject_permission_audit()
    `);
    try {
      await assert.rejects(changeAdministrator(await actor(primary), manager.id, {
        expectedVersion: manager.session_version, permissions: ["bookings.read"],
      }), /Synthetic audit rejection/);
      const stillCurrent = await call(authenticate, {}, await session(manager));
      assert.equal(stillCurrent.status, 200);
      assert.deepEqual(stillCurrent.data.adminAccess.permissions, ["reports.read"]);
      assert.equal((await acceptedUser(manager.email)).session_version, manager.session_version);
    } finally {
      await db.query(`
        DROP TRIGGER fixture_reject_permission_audit ON public.admin_security_events;
        DROP FUNCTION public.fixture_reject_permission_audit()
      `);
    }
  });

  let remaining;
  await t.test("concurrent Super Admin suspensions preserve an active Super Admin", async () => {
    const other = await seed("second-super@example.test", "admin", true);
    await assert.rejects(db.query(
      "UPDATE users SET account_status = 'suspended', session_version = session_version + 1 WHERE id = $1", [primary.id]
    ), /final active Super Admin/);
    await assert.rejects(db.query("INSERT INTO admin_access (user_id, tier, permissions) VALUES ($1, 'admin', ARRAY['unknown'])",
      [other.id]), { code: "23514" });
    await db.query("INSERT INTO admin_access (user_id, tier) VALUES ($1, 'super_admin')", [other.id]);
    const outcomes = await Promise.allSettled([
      changeAdministrator(await actor(primary), other.id, { expectedVersion: other.session_version, status: "suspended" }),
      changeAdministrator(await actor(other), primary.id, { expectedVersion: primary.session_version, status: "suspended" }),
    ]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
    const { rows } = await db.query(`
      SELECT u.* FROM users u JOIN admin_access a ON a.user_id = u.id
      WHERE u.account_status = 'active' AND a.tier = 'super_admin'
    `);
    assert.equal(rows.length, 1);
    remaining = rows[0];
    await assert.rejects(applicationDb.query("DELETE FROM admin_access WHERE user_id = $1", [remaining.id]), { code: "42501" });
  });

  await t.test("distributed login limits are applied atomically with separate mailbox budgets", async () => {
    const { admitLogin } = require("../src/services/authAttemptService");
    const outcomes = await Promise.all(Array.from({ length: 25 }, () => admitLogin("fixture-source", "budget@example.test")));
    assert.equal(outcomes.filter(Boolean).length, 20);
    assert.equal(await admitLogin("second-fixture-source", "budget@example.test"), false);
    assert.equal(await admitLogin("fixture-source", "independent@example.test"), true);
  });

  await t.test("active Super Admin recovery still requires both proofs and revokes the previous session", async () => {
    const token = randomBytes(32).toString("hex");
    const proof = randomBytes(32).toString("hex");
    await db.query(`
      INSERT INTO account_email_tokens (user_id, purpose, scope, token_hash, email, expires_at)
      VALUES ($1,'reset',$2,$3,$4,now() + interval '10 minutes')
    `, [remaining.id, scope, fingerprint(token), remaining.email]);
    await db.query(`
      INSERT INTO admin_email_recovery_grants (user_id, scope, email, proof_hash, expires_at)
      VALUES ($1,$2,$3,$4,now() + interval '10 minutes')
    `, [remaining.id, scope, remaining.email, fingerprint(proof)]);
    const newPassword = "Recovered synthetic administrator password";
    await assert.rejects(consumeReset({ token, password: newPassword }, "synthetic"), /Invalid/);
    await consumeReset({ token, password: newPassword, recoveryProof: proof }, "synthetic");
    assert.equal((await call(authenticate, {}, await session(remaining))).status, 401);
    const first = await call(login, { email: remaining.email, password: newPassword });
    const second = await call(login, { email: remaining.email, password: newPassword });
    assert.equal(first.status, 202);
    assert.equal(second.status, 202);
    assert.notEqual(first.data.pendingToken, second.data.pendingToken);
    const current = await acceptedUser(remaining.email);
    const firstToken = await session(current);
    const secondToken = await session(current);
    const loggedInActor = (await call(authenticate, {}, firstToken)).data;
    const app = require("express")();
    app.use("/api/admin", require("../src/routes/adminRoutes"));
    app.post("/api/auth/logout", authenticate, logout);
    const server = await new Promise((resolve, reject) => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
      listener.once("error", reject);
    });
    const request = (path, token, method = "GET") => fetch(
      `http://127.0.0.1:${server.address().port}${path}`, { method, headers: { Authorization: "Bearer " + token } }
    );
    try {
      assert.equal((await request("/api/admin/administrators", await session(manager))).status, 403);
      assert.equal((await request("/api/admin/administrators/" + remaining.id, await session(manager), "PATCH")).status, 403);
      assert.equal((await request("/api/admin/administrators", firstToken)).status, 200);
      assert.equal((await request("/api/auth/logout", firstToken, "POST")).status, 204);
      assert.equal((await request("/api/admin/administrators", firstToken)).status, 401);
      assert.equal((await request("/api/admin/administrators", secondToken)).status, 200);
      await assert.rejects(service.list(loggedInActor), { statusCode: 403 });
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    const survivingActor = (await call(authenticate, {}, secondToken)).data;
    const { events } = await service.listSecurityEvents(survivingActor);
    for (const name of ["bootstrap", "invite", "accept_invite", "revoke_invite", "permissions_changed", "suspended", "reactivated", "logout", "password_reset"]) {
      assert.ok(events.some(event => event.action === name), name);
    }
    assert.deepEqual(events.find(event => event.action === "permissions_changed").previous_permissions, ["bookings.read"]);
    assert.deepEqual(events.find(event => event.action === "permissions_changed").new_permissions, ["reports.read"]);
    await assert.rejects(applicationDb.query("UPDATE admin_security_events SET action = 'logout'"), { code: "42501" });
    for (const sensitive of [token, proof, password, remaining.email]) assert.ok(!JSON.stringify(events).includes(sensitive));
  });
});

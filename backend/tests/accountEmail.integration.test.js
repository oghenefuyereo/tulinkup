"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");
const { Resolver } = require("node:dns/promises");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

const socket = process.env.ACCOUNT_EMAIL_TEST_SOCKET;
if (!socket) {
  test("Account email PostgreSQL integration", { skip: "Set ACCOUNT_EMAIL_TEST_SOCKET to a fresh local fixture" }, () => {});
} else {
  assert.ok(path.isAbsolute(socket));
  run();
}

function run() {
  const db = new Pool({
    host: socket, port: 55439, database: "tulinkup_account_email_test",
    user: "messaging_test_admin", ssl: false,
  });
  process.env.ADMIN_MFA_ORIGIN = "https://admin-account.fixture.example";
  process.env.ADMIN_MFA_RP_ID = "admin-account.fixture.example";
  process.env.FRONTEND_URL = "https://account-fixture.example";
  process.env.ACCOUNT_EMAIL_KEY = randomBytes(32).toString("hex");
  process.env.ACCOUNT_EMAIL_ENABLED = "true";
  process.env.EMAIL_ENABLED = "true";
  delete process.env.RESEND_API_KEY;
  process.env.JWT_SECRET = "local-account-email-test";
  process.env.EMAIL_VERIFICATION_REQUIRED = "true";

  const originalFetch = global.fetch;
  global.fetch = () => { throw new Error("Network access prohibited in account fixture"); };
  const originals = [Resolver.prototype.resolveMx, Resolver.prototype.resolve4, Resolver.prototype.resolve6];
  Resolver.prototype.resolveMx = async () => [{ priority: 10, exchange: "mail.fixture.example" }];
  Resolver.prototype.resolve4 = async () => ["192.0.2.10"];
  Resolver.prototype.resolve6 = async () => [];

  async function connect() {
    const client = await db.connect();
    try {
      await client.query("SET ROLE tulinkup_backend");
      const realRelease = client.release.bind(client);
      client.release = () => realRelease(true);
      return client;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }
  const database = {
    connect,
    async query(...args) {
      const client = await connect();
      try { return await client.query(...args); } finally { client.release(); }
    },
  };
  const poolPath = require.resolve("../src/config/db");
  require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: database };
  const { issueSession } = require("../src/services/authSessionService");
  const { issueAdminSession } = require("../src/services/adminMfaState");
  const service = require("../src/services/accountEmailService");
  const { register, login } = require("../src/controllers/authController");
  const { forgotPassword, resetRequirements, resetPassword } = require("../src/controllers/accountEmailController");
  const { protect, authenticate } = require("../src/middleware/authMiddleware");
  const { authenticateSocialUser } = require("../src/services/socialAuthService");
  const { TERMS_VERSION, PRIVACY_VERSION } = require("../src/config/legal");

  const scope = process.env.FRONTEND_URL;
  const deliveries = [];
  async function deliver(message) {
    deliveries.push(message);
    return { sent: true };
  }
  const runCycle = () => service.runAccountEmailCycle(deliver);
  const latest = () => deliveries.at(-1);
  const tokenIn = message => /#token=([a-f0-9]{64})/.exec(message.text)?.[1];
  const codeIn = message => /code ([0-9]{6})/.exec(message.text)?.[1];
  const digest = value => createHash("sha256").update(value).digest("hex");
  const originalPassword = "A synthetic old password";
  const finalPassword = "A synthetic new password";

  async function user(email, role = "student", verified = false) {
    const result = await db.query(
      `INSERT INTO users (email, role, full_name, password_hash, email_verified_at)
       VALUES ($1,$2,'Fixture User',$3,CASE WHEN $4::boolean THEN now() END) RETURNING *`,
      [email, role, await bcrypt.hash(originalPassword, 4), verified]
    );
    return result.rows[0];
  }

  function call(handler, body, token) {
    return new Promise((resolve, reject) => {
      const req = { body, ip: "fixture", headers: token ? { authorization: "Bearer " + token } : {} };
      const res = {
        statusCode: 200,
        set() { return this; },
        status(value) { this.statusCode = value; return this; },
        json(data) { resolve({ status: this.statusCode, data }); },
      };
      Promise.resolve(handler(req, res, () => res.json(req.user))).catch(reject);
    });
  }

  async function request(email, purpose = "verify") {
    await service.requestAccountEmail(email, purpose, "fixture");
    await runCycle();
  }

  function registration(email) {
    return {
      email, full_name: "Fixture User", role: "student", password: "Ignored browser password",
      termsAccepted: true, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION,
    };
  }

  function migrate(file) {
    return db.query(readFileSync(path.join(__dirname, "../migrations", file), "utf8"));
  }

  before(async () => {
    const { rows: [info] } = await db.query(
      "SELECT current_database() AS name, to_regclass('public.users') AS users"
    );
    assert.equal(info.name, "tulinkup_account_email_test");
    assert.equal(info.users, null, "Use a fresh disposable database");
    await db.query(`
      CREATE TABLE public.users (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email varchar(255) NOT NULL UNIQUE,
        full_name text NOT NULL, password_hash text NOT NULL, role text NOT NULL,
        account_status text NOT NULL DEFAULT 'active'
      );
      CREATE TABLE public.oauth_accounts (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id bigint NOT NULL REFERENCES public.users(id),
        provider text NOT NULL, provider_user_id text NOT NULL, provider_email text NOT NULL,
        CONSTRAINT oauth_provider_identity_key UNIQUE (provider, provider_user_id),
        CONSTRAINT oauth_user_provider_key UNIQUE (user_id, provider)
      );
      GRANT SELECT, INSERT, UPDATE ON public.users TO tulinkup_backend;
      GRANT SELECT, INSERT ON public.oauth_accounts TO tulinkup_backend;
    `);
    await migrate("001_user_legal_acceptances.sql");
    await migrate("011_account_email_security.sql");
    // Verify that normalization conflicts abort the forward migration before touching data.
    await db.query(`INSERT INTO users (email, full_name, password_hash, role)
      VALUES ('Conflict@EXAMPLE.test', 'Fixture', 'mock', 'student'),
             ('Conflict@example.test', 'Fixture', 'mock', 'student')`);
    // Use a dedicated connection so the failed transaction is explicitly rolled back.
    const client = await db.connect();
    try {
      await assert.rejects(client.query(readFileSync(path.join(__dirname, "../migrations/017_account_email_ownership.sql"), "utf8")),
        /normalization conflicts/);
      await client.query("ROLLBACK");
    } finally { client.release(); }
    assert.equal((await db.query("SELECT count(*)::int AS count FROM users")).rows[0].count, 2);
    await db.query("DELETE FROM users");
    await db.query("CREATE UNIQUE INDEX users_email_normalized_key ON public.users (lower(TRIM(BOTH FROM email)))");
    const verified = await user("LegacyVerified@example.test", "student", true);
    const seen = await user("LegacyAdmin@example.test", "admin");
    const indexes = () => db.query(`
      SELECT ci.relname AS name, i.indexrelid, pg_get_indexdef(i.indexrelid) AS definition
      FROM pg_index i JOIN pg_class ci ON ci.oid = i.indexrelid
      WHERE i.indrelid IN ('public.users'::regclass, 'public.oauth_accounts'::regclass)
      ORDER BY ci.relname`).then(result => result.rows);
    const existing = await indexes();
    assert.deepEqual(existing.map(index => index.name), [
      "oauth_accounts_pkey", "oauth_provider_identity_key", "oauth_user_provider_key",
      "users_email_key", "users_email_normalized_key", "users_pkey",
    ]);
    await migrate("017_account_email_ownership.sql");
    const migrated = await indexes();
    assert.deepEqual(migrated.filter(index => index.name !== "users_account_email_key_idx"), existing);
    assert.equal(migrated.length, existing.length + 1);
    assert.deepEqual((await db.query("SELECT * FROM users WHERE id IN ($1, $2) ORDER BY id", [verified.id, seen.id])).rows,
      [verified, seen]);
    await migrate("019_admin_rbac.sql");
    await migrate("020_rbac_security.sql");
    await migrate("021_admin_mfa.sql");
    await migrate("022_emergency_admin_recovery.sql");
    await migrate("023_administrator_management.sql");
  });

  after(async () => {
    global.fetch = originalFetch;
    [Resolver.prototype.resolveMx, Resolver.prototype.resolve4, Resolver.prototype.resolve6] = originals;
    await db.end();
  });

  test("registration is generic under concurrent duplicate requests and requires ownership before password setup", async () => {
    const email = "Pending+school@EXAMPLE.test";
    const body = registration(email);
    const requests = await Promise.all([call(register, body), call(register, body)]);
    assert.equal(requests[0].status, 202);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM users WHERE public.account_email_key(email) = $1",
      ["Pending+school@example.test"])).rows[0].count, 1);
    assert.equal((await call(login, { email, password: body.password })).status, 401);

    await runCycle();
    const message = latest();
    assert.equal(message.to, "Pending+school@example.test");
    assert.match(codeIn(message), /^[0-9]{6}$/);
    assert.match(tokenIn(message), /^[a-f0-9]{64}$/);
    await assert.rejects(service.consumeVerification({ token: tokenIn(message) }, "fixture"), { code: "PASSWORD_REQUIRED" });
    await service.consumeVerification({ token: tokenIn(message), password: finalPassword }, "fixture");
    assert.equal((await call(login, { email, password: finalPassword })).status, 200);
    await assert.rejects(service.consumeVerification({ email, code: codeIn(message), password: finalPassword }, "fixture"), /Invalid/);
  });

  test("incomplete tutor registration requires mailbox proof and initial password by code", async () => {
    const email = "pending-tutor@example.test";
    assert.equal((await call(register, { ...registration(email), role: "tutor" })).status, 202);
    await runCycle();
    const code = codeIn(latest());
    const invalid = code === "000000" ? "000001" : "000000";
    await assert.rejects(service.consumeVerification({ email, code: invalid, password: finalPassword }, "fixture"),
      /Invalid verification code/);
    await assert.rejects(service.consumeVerification({ email, code }, "fixture"), { code: "PASSWORD_REQUIRED" });
    await service.consumeVerification({ email, code, password: finalPassword }, "fixture");
    assert.equal((await call(login, { email, password: finalPassword })).status, 200);
    const { rows: [account] } = await db.query("SELECT password_reset_at FROM users WHERE email = $1", [email]);
    assert.equal(account.password_reset_at, null);
  });

  for (const role of ["student", "tutor", "admin", "oauth"]) {
    for (const method of ["code", "link"]) {
      test(`${role} retains existing credentials after email verification by ${method}`, async () => {
        const email = `${role}-${method}@example.test`;
        const oauth = role === "oauth";
        const account = await user(email, oauth ? "student" : role);
        const previousReset = new Date("2025-01-01T00:00:00Z");
        await db.query("UPDATE users SET password_reset_at = $1 WHERE id = $2", [previousReset, account.id]);
        const provider = {
          provider: "google", providerUserId: `fixture-oauth-${method}`, email,
          fullName: "Fixture User", emailOwnershipConfirmed: false,
        };
        if (oauth) {
          await db.query(
            "INSERT INTO oauth_accounts (user_id, provider, provider_user_id, provider_email) VALUES ($1, $2, $3, $4)",
            [account.id, provider.provider, provider.providerUserId, email]
          );
        }

        const oldToken = role === "admin"
          ? issueSession(account)
          : oauth
            ? (await authenticateSocialUser(provider)).token
            : (await call(login, { email, password: originalPassword })).data.token;
        const oldSession = await call(authenticate, {}, oldToken);
        assert.equal(oldSession.status, role === "admin" ? 403 : 200);
        const { createSocketTicket, verifySocketTicket } = require("../src/realtime/socketTicketService");
        const oldTicket = role === "admin" ? null : verifySocketTicket(createSocketTicket(oldSession.data).ticket);
        await request(email);
        const message = latest();
        const code = { email, code: codeIn(message) };
        const link = { token: tokenIn(message) };
        const proof = method === "code" ? code : link;
        await service.consumeVerification(proof, "fixture");
        await assert.rejects(service.consumeVerification(method === "code" ? link : code, "fixture"), /Invalid/);

        const { rows: [verified] } = await db.query("SELECT * FROM users WHERE id = $1", [account.id]);
        assert.ok(verified.email_verified_at);
        assert.equal(verified.password_hash, account.password_hash);
        assert.deepEqual(verified.password_reset_at, previousReset);
        assert.equal(verified.session_version, account.session_version + 1);
        assert.equal((await call(authenticate, {}, oldToken)).status, 401);

        if (role === "admin") {
          await db.query("INSERT INTO admin_access (user_id, tier) VALUES ($1, 'admin')", [account.id]);
        }
        const newToken = role === "admin"
          ? await issueAdminSession(db, verified)
          : oauth
            ? (await authenticateSocialUser(provider)).token
            : (await call(login, { email, password: originalPassword })).data.token;
        const newSession = await call(protect, {}, newToken);
        assert.equal(newSession.status, 200);
        if (oldTicket) {
          assert.notEqual(oldTicket.sessionVersion, verified.session_version);
          assert.equal(verifySocketTicket(createSocketTicket(newSession.data).ticket).sessionVersion, verified.session_version);
        }
        if (!oauth) assert.equal((await call(login, { email, password: finalPassword })).status, 401);
      });
    }
  }

  test("hosted uniqueness reserves case variants without routing recovery to a different mailbox", async () => {
    const insert = await user("Original+tag@example.test", "student", true);
    const duplicate = await call(register, registration("original+tag@EXAMPLE.test"));
    assert.equal(duplicate.status, 202);
    const previousDeliveries = deliveries.length;
    await runCycle();
    assert.equal(deliveries.length, previousDeliveries);
    assert.equal((await call(login, { email: "Original+tag@EXAMPLE.test", password: originalPassword })).status, 200);
    assert.equal((await call(login, { email: "original+tag@example.test", password: originalPassword })).status, 401);
    await request("original+tag@EXAMPLE.test", "reset");
    assert.equal(deliveries.length, previousDeliveries);
    await request("Original+tag@EXAMPLE.test", "reset");
    assert.equal(latest().to, insert.email);
    await service.consumeReset({ token: tokenIn(latest()), password: finalPassword }, "fixture");
    assert.equal((await call(login, { email: insert.email, password: finalPassword })).status, 200);

    const concurrent = await Promise.all([
      call(register, registration("Concurrent+tag@school.example")),
      call(register, registration("concurrent+tag@SCHOOL.example")),
    ]);
    assert.equal(concurrent[0].status, 202);
    assert.deepEqual(concurrent[0], concurrent[1]);
    const { rows } = await db.query("SELECT email FROM users WHERE lower(TRIM(BOTH FROM email)) = $1",
      ["concurrent+tag@school.example"]);
    assert.equal(rows.length, 1);
    await runCycle();
    await runCycle();
    assert.equal(deliveries.filter(message => message.to.toLowerCase() === "concurrent+tag@school.example").length, 1);
    assert.ok(deliveries.some(message => message.to === rows[0].email));
  });

  test("codes count exactly five failed attempts and both methods are atomically single use", async () => {
    const email = "code@example.test";
    const account = await user(email);
    await request(email);
    const message = latest();
    const code = codeIn(message);
    for (let count = 0; count < 5; count++) {
      await assert.rejects(service.consumeVerification({ code: code === "000000" ? "000001" : "000000", email }, "fixture"), /Invalid verification code/);
    }
    await assert.rejects(service.consumeVerification({ code, email, password: finalPassword }, "fixture"), { status: 429 });
    await service.consumeVerification({ token: tokenIn(message), password: finalPassword }, "fixture");
    const { rows: [verified] } = await db.query("SELECT password_hash FROM users WHERE id = $1", [account.id]);
    assert.equal(verified.password_hash, account.password_hash, "Ignore supplied passwords for established accounts");

    const second = "race@example.test";
    await user(second);
    await request(second);
    const race = latest();
    const attempts = await Promise.allSettled([
      service.consumeVerification({ code: codeIn(race), email: second, password: finalPassword }, "fixture"),
      service.consumeVerification({ token: tokenIn(race), password: finalPassword }, "fixture"),
    ]);
    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    await assert.rejects(service.consumeVerification({ token: tokenIn(race), password: finalPassword }, "fixture"), /Invalid/);
  });

  test("expiry, cooldown, reissue and retry preserve credential semantics", async () => {
    const email = "retry@example.test";
    const account = await user(email);
    await service.requestAccountEmail(email, "verify", "fixture");
    let attempted;
    await service.runAccountEmailCycle(async message => { attempted = message; throw new Error("fixture delivery failure"); });
    const { rows: [pending] } = await db.query("SELECT * FROM account_email_tokens WHERE user_id = $1", [account.id]);
    assert.equal(pending.delivery_attempts, 1);
    assert.ok(pending.delivery_after > pending.requested_at);
    assert.equal(pending.delivery_cipher.includes(tokenIn(attempted)), false);
    assert.equal(pending.token_hash, digest(tokenIn(attempted)));
    assert.equal((await db.query("SELECT email_verified_at FROM users WHERE id = $1", [account.id])).rows[0].email_verified_at, null);

    await db.query("UPDATE account_email_tokens SET delivery_after = now() WHERE user_id = $1", [account.id]);
    await request(email); // Inside cooldown, this is a retry of the original outbox entry.
    assert.equal(latest().idempotencyKey, attempted.idempotencyKey);
    assert.equal(tokenIn(latest()), tokenIn(attempted));

    await db.query("UPDATE account_email_tokens SET requested_at = now() - interval '61 seconds', code_expires_at = now() WHERE user_id = $1", [account.id]);
    await assert.rejects(service.consumeVerification({ code: codeIn(attempted), email }, "fixture"), /expired/);
    await request(email);
    const replacement = latest();
    assert.notEqual(tokenIn(replacement), tokenIn(attempted));
    assert.notEqual(codeIn(replacement), codeIn(attempted));
    await assert.rejects(service.consumeVerification({ token: tokenIn(attempted) }, "fixture"), /Invalid/);
    await db.query("UPDATE account_email_tokens SET requested_at = now() - interval '2 days', expires_at = now() WHERE user_id = $1", [account.id]);
    await assert.rejects(service.consumeVerification({ token: tokenIn(replacement) }, "fixture"), /expired/);
  });

  test("distributed address budget is independent of account existence", async () => {
    const email = "no-account@example.test";
    for (let count = 0; count < 6; count++) {
      await service.requestAccountEmail(email, "verify", "fixture");
      await runCycle();
    }
    await service.requestAccountEmail(email, "verify", "fixture");
    assert.equal((await db.query("SELECT count(*)::int AS count FROM account_email_requests")).rows[0].count, 0);
  });

  test("unverified existing sessions are restricted, and administrator recovery needs two proofs", async () => {
    const { rows: [admin] } = await db.query("SELECT * FROM users WHERE email = 'LegacyAdmin@example.test'");
    const oldToken = issueSession(admin);
    assert.equal((await call(authenticate, {}, oldToken)).status, 403);
    assert.equal((await call(protect, {}, oldToken)).status, 403);
    process.env.EMAIL_VERIFICATION_REQUIRED = "false";
    assert.equal((await call(protect, {}, oldToken)).status, 403);
    process.env.EMAIL_VERIFICATION_REQUIRED = "true";

    await request(admin.email);
    await service.consumeVerification({ email: admin.email, code: codeIn(latest()) }, "fixture");
    assert.equal((await call(protect, {}, oldToken)).status, 401);
    await db.query("INSERT INTO admin_access (user_id, tier) VALUES ($1, 'admin')", [admin.id]);
    const pending = await call(login, { email: admin.email, password: originalPassword });
    assert.equal(pending.status, 202);
    const verifiedAdminToken = await issueAdminSession(db, { ...admin, session_version: admin.session_version + 1 });
    assert.equal((await call(protect, {}, verifiedAdminToken)).status, 200);

    const count = deliveries.length;
    const generic = await call(forgotPassword, { email: "unknown-recovery@example.test" });
    assert.deepEqual(generic, { status: 200, data: { success: true, message: service.genericMessage } });
    await runCycle();
    assert.deepEqual(await call(forgotPassword, { email: admin.email }), generic);
    await runCycle();
    assert.equal(deliveries.length, count);
    assert.equal((await db.query(
      "SELECT 1 FROM account_email_tokens WHERE user_id = $1 AND purpose = 'reset'", [admin.id]
    )).rowCount, 0);
    const proof = randomBytes(32).toString("hex");
    await assert.rejects(database.query(
      "INSERT INTO admin_email_recovery_grants (user_id, email, scope, proof_hash, expires_at) VALUES ($1,$2,$3,$4,now()+interval '15 minutes')",
      [admin.id, admin.email, scope, digest(proof)]
    ), { code: "42501" });
    await db.query(
      "INSERT INTO admin_email_recovery_grants (user_id, email, scope, proof_hash, expires_at) VALUES ($1,$2,$3,$4,now()+interval '15 minutes')",
      [admin.id, admin.email, scope, digest(proof)]
    );
    assert.deepEqual(await call(forgotPassword, { email: admin.email }), generic);
    await runCycle();
    assert.equal(deliveries.length, count + 1);
    const recoveryEmail = latest();
    assert.equal(recoveryEmail.to, admin.email);
    assert.ok(recoveryEmail.text.includes("separate recovery proof"));
    assert.ok(!recoveryEmail.text.includes(proof) && !recoveryEmail.html.includes(proof));
    const token = tokenIn(recoveryEmail);
    assert.match(token, /^[a-f0-9]{64}$/);
    assert.deepEqual(await call(resetRequirements, { token, role: "student" }), {
      status: 200,
      data: { success: true, requiresRecoveryProof: true },
    });
    await db.query("UPDATE admin_email_recovery_grants SET expires_at = now() WHERE user_id = $1", [admin.id]);
    const invalid = { status: 400, data: { success: false, message: "Invalid or expired link." } };
    assert.deepEqual(await call(resetRequirements, { token }), invalid);
    assert.deepEqual(await call(resetPassword, { token, password: finalPassword, recoveryProof: proof }), invalid);
    await db.query("UPDATE admin_email_recovery_grants SET expires_at = now() + interval '15 minutes' WHERE user_id = $1", [admin.id]);
    assert.deepEqual(await call(resetPassword, { token, password: finalPassword, role: "student", requiresRecoveryProof: false }), invalid);
    await assert.rejects(service.consumeReset({ token, password: finalPassword, recoveryProof: "f".repeat(64) }, "fixture"), /Invalid/);
    await service.consumeReset({ token, password: finalPassword, recoveryProof: proof }, "fixture");
    await assert.rejects(service.consumeReset({ token, password: finalPassword, recoveryProof: proof }, "fixture"), /Invalid/);
    assert.equal((await call(protect, {}, verifiedAdminToken)).status, 401);
    assert.deepEqual(await call(resetRequirements, { token }), invalid);
    const recovered = await call(login, { email: admin.email, password: finalPassword });
    assert.equal(recovered.status, 202);
    assert.equal(recovered.data.mfaRequired, true);
    assert.equal(recovered.data.token, undefined);

    const replacementProof = randomBytes(32).toString("hex");
    await db.query(
      `UPDATE admin_email_recovery_grants
       SET proof_hash = $2, expires_at = now() + interval '15 minutes', consumed_at = NULL
       WHERE user_id = $1 AND consumed_at IS NOT NULL`,
      [admin.id, digest(replacementProof)]
    );
    await db.query(
      `UPDATE account_email_tokens SET requested_at = now() - interval '2 minutes'
       WHERE user_id = $1 AND purpose = 'reset'`, [admin.id]
    );
    await request(admin.email, "reset");
    const replacementToken = tokenIn(latest());
    assert.notEqual(replacementToken, token);
    assert.deepEqual(await call(resetRequirements, { token: replacementToken }), {
      status: 200, data: { success: true, requiresRecoveryProof: true },
    });
    assert.deepEqual(await call(resetPassword, {
      token: replacementToken, password: originalPassword, recoveryProof: proof,
    }), invalid);
    assert.equal((await call(resetPassword, {
      token: replacementToken, password: originalPassword, recoveryProof: replacementProof,
    })).status, 200);
  });

  test("recovery requirements expose only a boolean for a valid student reset link", async () => {
    const account = await user("recovery-student@example.test");
    await request(account.email, "reset");
    const token = tokenIn(latest());
    const invalid = { status: 400, data: { success: false, message: "Invalid or expired link." } };
    for (const invalidToken of [undefined, "bad", randomBytes(32).toString("hex")]) {
      assert.deepEqual(await call(resetRequirements, { token: invalidToken, role: "admin" }), invalid);
    }
    const valid = { status: 200, data: { success: true, requiresRecoveryProof: false } };
    assert.deepEqual(await call(resetRequirements, { token, role: "admin" }), valid);
    assert.deepEqual(await call(resetRequirements, { token }), valid);
    await db.query("UPDATE account_email_tokens SET requested_at = now() - interval '1 hour', expires_at = now() WHERE user_id = $1", [account.id]);
    assert.deepEqual(await call(resetRequirements, { token }), invalid);
    await request(account.email, "reset");
    const replacement = tokenIn(latest());
    assert.notEqual(replacement, token);
    assert.deepEqual(await call(resetRequirements, { token: replacement }), valid);
    assert.equal((await call(resetPassword, { token: replacement, password: finalPassword })).status, 200);
    assert.deepEqual(await call(resetRequirements, { token: replacement }), invalid);
    assert.equal((await call(login, { email: account.email, password: finalPassword })).status, 200);
  });

  test("password recovery proves possession and invalidates verification grants and sessions", async () => {
    const account = await user("recover@example.test", "tutor");
    await request(account.email);
    const oldVerification = tokenIn(latest());
    await request(account.email, "reset");
    const resetToken = tokenIn(latest());
    assert.deepEqual(await call(resetRequirements, { token: oldVerification }), {
      status: 400, data: { success: false, message: "Invalid or expired link." },
    });
    assert.deepEqual(await call(resetRequirements, { token: resetToken }), {
      status: 200, data: { success: true, requiresRecoveryProof: false },
    });
    await assert.rejects(service.consumeReset({ token: resetToken, password: originalPassword }, "fixture"), /different/);
    await service.consumeReset({ token: resetToken, password: finalPassword }, "fixture");
    await assert.rejects(service.consumeVerification({ token: oldVerification }, "fixture"), /Invalid/);
    const result = await call(login, { email: account.email, password: finalPassword });
    assert.equal(result.data.user.verificationRequired, false);
  });

  test("OAuth credits eligible fresh evidence without linking passwords or backfilling historical accounts", async () => {
    const registration = {
      mode: "register", role: "student", termsAccepted: true,
      termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION,
    };
    const google = { provider: "google", providerUserId: "fixture-a", email: "fresh@school.example", fullName: "Fixture User", emailOwnershipConfirmed: true };
    const fresh = await authenticateSocialUser(google, registration);
    assert.equal(fresh.user.verificationRequired, false);
    const github = { ...google, provider: "github", providerUserId: "fixture-b" };
    await assert.rejects(authenticateSocialUser(github, registration), { status: 409 });
    await assert.rejects(authenticateSocialUser({ ...github, email: "Fresh@SCHOOL.example" }, registration), { status: 409 });
    assert.equal((await db.query("SELECT count(*)::int AS count FROM oauth_accounts WHERE provider_user_id = 'fixture-b'")).rows[0].count, 0);
    const historical = await user("history@example.test");
    await db.query("INSERT INTO oauth_accounts (user_id, provider, provider_user_id, provider_email) VALUES ($1,'google','historic',$2)", [historical.id, historical.email]);
    const result = await authenticateSocialUser({ ...google, providerUserId: "historic", email: "different@example.test" });
    assert.equal(result.user.email, historical.email);
    assert.equal(result.user.verificationRequired, true);
    const thirdParty = await authenticateSocialUser({ ...google, providerUserId: "fixture-c",
      email: "thirdparty@example.test", emailOwnershipConfirmed: false }, registration);
    assert.equal(thirdParty.user.verificationRequired, true);
    await runCycle();
    await service.consumeVerification({ token: tokenIn(latest()) }, "fixture");
    assert.equal((await authenticateSocialUser({ ...google, providerUserId: "fixture-c",
      email: "thirdparty@example.test", emailOwnershipConfirmed: false })).user.verificationRequired, false);
  });
}

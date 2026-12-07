"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { Pool } = require("pg");

const socket = process.env.BACKGROUND_TEST_SOCKET;
const databaseName = process.env.BACKGROUND_TEST_DATABASE || "tulinkup_background_test";

test("sandbox background verification with production migrations and direct HTTP permissions", {
  skip: !socket && "Set BACKGROUND_TEST_SOCKET to a fresh private PostgreSQL fixture",
}, async t => {
  assert.ok(path.isAbsolute(socket));
  const db = new Pool({
    host: socket, port: 55439, database: databaseName, user: "messaging_test_admin", ssl: false,
  });
  t.after(() => db.end());
  const { rows: [fixture] } = await db.query("SELECT current_database() AS name, to_regclass('public.users') AS users");
  assert.equal(fixture.name, databaseName);
  assert.equal(fixture.users, null, "Use a fresh disposable fixture");
  await db.query(`
    CREATE TABLE public.users (
      id bigint PRIMARY KEY, full_name text NOT NULL, email text NOT NULL UNIQUE,
      password_hash text NOT NULL, role text NOT NULL, account_status text NOT NULL DEFAULT 'active'
    );
    CREATE TABLE public.oauth_accounts (
      user_id bigint NOT NULL REFERENCES public.users(id),
      provider text NOT NULL, provider_user_id text NOT NULL, UNIQUE (provider, provider_user_id)
    );
    GRANT SELECT, INSERT, UPDATE ON public.users TO tulinkup_backend;
    GRANT SELECT ON public.oauth_accounts TO tulinkup_backend;
  `);
  for (const migration of ["005_tutor_verifications", "006_verification_providers", "007_didit_verification_provider",
    "008_didit_reservation_recovery", "011_account_email_security", "012_background_verification_sandbox",
    "017_account_email_ownership", "019_admin_rbac", "020_rbac_security", "021_admin_mfa", "022_emergency_admin_recovery", "023_administrator_management"]) {
    const sql = readFileSync(path.join(__dirname, "../migrations", migration + ".sql"), "utf8");
    await db.query(/^00[5-8]_/.test(migration) ? "BEGIN;\n" + sql + "\nCOMMIT;" : sql);
  }
  await db.query(`
    INSERT INTO users (id, full_name, email, password_hash, role, email_verified_at) VALUES
      (10,'Synthetic Tutor','tutor@example.test','fixture','tutor',now()),
      (11,'Synthetic Reviewer','reviewer@example.test','fixture','admin',now()),
      (12,'Synthetic Reader','reader@example.test','fixture','admin',now()),
      (13,'Other Synthetic Tutor','other@example.test','fixture','tutor',now()),
      (14,'Synthetic Student','student@example.test','fixture','student',now()),
      (15,'Synthetic Unassigned Admin','unassigned@example.test','fixture','admin',now()),
      (16,'Synthetic Action Reviewer','action@example.test','fixture','admin',now());
    INSERT INTO admin_access (user_id, tier, permissions) VALUES
      (11,'super_admin','{}'), (12,'admin',ARRAY['verification.read']),
      (16,'admin',ARRAY['verification.review']);
  `);

  const database = {
    async connect() {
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
    },
    async query(...args) {
      const client = await this.connect();
      try { return await client.query(...args); } finally { client.release(); }
    },
  };
  const poolFile = require.resolve("../src/config/db");
  require.cache[poolFile] = { id: poolFile, filename: poolFile, loaded: true, exports: database };
  process.env.BACKGROUND_VERIFICATION_SANDBOX_ENABLED = "true";
  process.env.FRONTEND_URL = "http://localhost:3000";
  process.env.EMAIL_VERIFICATION_REQUIRED = "false";
  process.env.JWT_SECRET = "synthetic-background-fixture";

  const { issueSession, verifySession, sessionDigest } = require("../src/services/authSessionService");
  const { issueAdminSession } = require("../src/services/adminMfaState");
  const service = require("../src/services/backgroundVerificationService");
  const sessions = {};
  for (const [id, role] of [[10, "tutor"], [11, "admin"], [12, "admin"], [13, "tutor"], [14, "student"], [15, "admin"], [16, "admin"]]) {
    const user = { id, role, session_version: 0 };
    sessions[id] = role === "admin" && id !== 15 ? await issueAdminSession(db, user) : issueSession(user);
  }
  const app = require("express")();
  app.use(require("express").json({ limit: "16kb" }));
  app.use("/tutor", require("../src/routes/tutorVerificationRoutes"));
  app.use("/admin", require("../src/routes/adminRoutes"));
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  t.after(() => new Promise(resolve => server.close(resolve)));
  const localFetch = global.fetch;
  global.fetch = (url, ...rest) => {
    assert.equal(new URL(url).origin, origin, "Provider and billing traffic are forbidden in this fixture");
    return localFetch(url, ...rest);
  };
  t.after(() => { global.fetch = localFetch; });

  async function request(url, user, method = "GET", payload) {
    const response = await fetch(origin + url, {
      method, headers: {
        ...(user ? { Authorization: "Bearer " + sessions[user] } : {}),
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      body: payload && JSON.stringify(payload),
    });
    return { status: response.status, cache: response.headers.get("cache-control"), data: await response.json() };
  }
  const tutorStatus = user => request("/tutor/background", user);
  const submit = (user, method, payload) => request("/tutor/background/" + method + "/start", user, "POST", payload);
  const adminList = user => request("/admin/background-verifications", user);
  const action = (user, id, value) => request("/admin/background-verifications/" + id + "/" + value, user, "POST");

  let manualId, manualOtherId;
  await t.test("manual background requests serialize and return authoritative ownership", async () => {
    const empty = await tutorStatus(10);
    assert.equal(empty.cache, "no-store");
    assert.equal(empty.data.verification, null);
    assert.equal((await submit(10, "manual", { documents: ["not accepted"] })).status, 400);
    const manual = await submit(10, "manual");
    assert.equal(manual.status, 201);
    manualId = manual.data.verification.id;
    const duplicates = await Promise.all([submit(10, "manual"), submit(10, "manual")]);
    assert.deepEqual(duplicates.map(result => result.status), [200, 200]);
    assert.ok(duplicates.every(result => result.data.verification.id === manualId && !result.data.created));

    const other = await submit(13, "manual");
    assert.equal(other.status, 201);
    manualOtherId = other.data.verification.id;

    assert.deepEqual((await tutorStatus(10)).data.verifications.map(row => row.id), [manualId]);
    assert.deepEqual((await tutorStatus(13)).data.verifications.map(row => row.id), [manualOtherId]);
    assert.equal((await request("/tutor/" + manualOtherId, 10)).status, 404);

    const { rows } = await db.query(
      "SELECT method, evidence_code FROM public.background_verification_simulations ORDER BY verification_id"
    );
    assert.deepEqual(rows, [
      { method: "manual", evidence_code: "sample_document" },
      { method: "manual", evidence_code: "sample_document" }
    ]);
  });

  await t.test("dedicated tutor status survives the mixed history limit and newer terminal entries", async () => {
    await db.query(`
      INSERT INTO tutor_verifications (tutor_user_id,verification_type,provider,environment,status,reviewed_at,reviewed_by,submitted_at)
      SELECT 10,'identity','manual','test','rejected',now(),11,now() + interval '1 second'
      FROM generate_series(1,100);
      INSERT INTO tutor_verifications (tutor_user_id,verification_type,provider,environment,status,reviewed_at,reviewed_by,submitted_at)
      VALUES (10,'background','manual','test','rejected',now(),11,now()+interval '1 second')
    `);
    assert.ok(!(await request("/tutor", 10)).data.verifications.some(record => record.id === manualId));
    const current = await tutorStatus(10);
    assert.equal(current.data.verification.id, manualId);
    assert.equal(current.data.verification.status, "pending");
  });

  await t.test("direct access rejects student, guest, cross-tier, stale and revoked sessions", async () => {
    assert.equal((await tutorStatus()).status, 401);
    assert.equal((await tutorStatus(14)).status, 403);
    assert.equal((await tutorStatus(11)).status, 403);
    assert.equal((await adminList(15)).status, 403);
    assert.equal((await adminList(16)).status, 403);
    assert.equal((await action(10, manualId, "start-review")).status, 403);
    assert.equal((await action(12, manualId, "start-review")).status, 403);
    assert.equal((await adminList(12)).status, 200);
    await db.query("UPDATE users SET session_version = 1 WHERE id = 11");
    assert.equal((await action(11, manualId, "start-review")).status, 401);
    sessions[11] = await issueAdminSession(db, { id: 11, role: "admin", session_version: 1 });
    const afterLogout = issueSession({ id: 10, role: "tutor", session_version: 0 });
    const digest = sessionDigest(verifySession(sessions[10]));
    await db.query("INSERT INTO revoked_auth_sessions VALUES ($1, now()+interval '10 minutes')", [digest]);
    assert.equal((await submit(10, "manual")).status, 401);
    await assert.rejects(service.startBackgroundVerification({
      userId: "10", role: "tutor", sessionVersion: 0, sessionDigest: digest,
    }, "manual"), { statusCode: 403 });
    sessions[10] = afterLogout;
  });

  await t.test("Start review, approval, rejection and history use one transactional transition", async () => {
    assert.equal((await action(11, manualId, "approve")).status, 409);
    assert.equal((await action(11, manualId, "unknown")).status, 400);
    const contenders = await Promise.all([action(11, manualId, "start-review"), action(16, manualId, "start-review")]);
    assert.deepEqual(contenders.map(result => result.status).sort(), [200, 409]);
    assert.equal(contenders.find(result => result.status === 200).data.verification.status, "under_review");
    assert.equal((await tutorStatus(10)).data.verification.status, "under_review");
    const approved = await action(11, manualId, "approve");
    assert.equal(approved.data.verification.status, "verified");
    assert.ok(approved.data.verification.expires_at);
    assert.equal((await request("/tutor/" + manualId, 10)).data.verification.currently_verified, false);
    assert.equal((await action(11, manualId, "expire")).status, 409);
    assert.equal((await action(11, manualOtherId, "start-review")).status, 200);
    assert.equal((await action(11, manualOtherId, "reject")).data.verification.status, "rejected");
    assert.equal((await tutorStatus(13)).data.verification.reason_code, "background_check_unconfirmed");
    const list = (await adminList(11)).data.verifications;
    const manual = list.find(record => record.id === manualId);
    assert.deepEqual(manual.events.map(event => event.event_type), ["verified", "review_started", "submitted"]);
    assert.ok(manual.events.every(event => !Object.hasOwn(event, "actor_user_id")));
    // Force equal timestamps across numeric ID boundaries to exercise LIMIT order.
    await db.query(`
      INSERT INTO tutor_verification_events (verification_id, actor_user_id, event_type, created_at)
      SELECT $1, 11, 'document_accessed', '2020-01-01T00:00:00Z' FROM generate_series(1,25)
    `, [manualId]);
    const { rows: expected } = await db.query(`
      SELECT id::text FROM tutor_verification_events WHERE verification_id = $1
      ORDER BY created_at DESC, tutor_verification_events.id DESC LIMIT 20
    `, [manualId]);
    const history = (await adminList(11)).data.verifications.find(record => record.id === manualId).events;
    assert.deepEqual(history.map(event => event.id), expected.map(event => event.id));
    await assert.rejects(database.query("UPDATE tutor_verification_events SET reason_code = NULL"), { code: "42501" });
    await assert.rejects(database.query("DELETE FROM tutor_verification_events"), { code: "42501" });
    assert.equal((await action(11, manualId, "revoke")).data.verification.status, "revoked");
    assert.equal((await submit(13, "manual")).status, 201);
  });

  await t.test("a failed event write rolls back the decision and preserves safe diagnostics", async () => {
    const id = (await tutorStatus(13)).data.verification.id;
    await db.query(`
      CREATE FUNCTION fixture_reject_review_event() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Synthetic audit failure'; END $$;
      CREATE TRIGGER fixture_reject_review_event BEFORE INSERT ON tutor_verification_events
      FOR EACH ROW WHEN (NEW.event_type = 'review_started') EXECUTE FUNCTION fixture_reject_review_event();
    `);
    try {
      const rejected = await action(11, id, "start-review");
      assert.equal(rejected.status, 503);
      assert.doesNotMatch(rejected.data.message, /Synthetic audit failure/);
      assert.equal((await tutorStatus(13)).data.verification.status, "pending");
    } finally {
      await db.query("DROP TRIGGER fixture_reject_review_event ON tutor_verification_events");
    }
    assert.equal((await action(11, id, "start-review")).status, 200);
    assert.equal((await action(11, id, "resubmit")).data.verification.status, "requires_resubmission");
    assert.equal((await tutorStatus(13)).data.verification.reason_code, "additional_information_required");
  });
});

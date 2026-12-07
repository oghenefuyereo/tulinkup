"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const { createHmac, randomUUID } = require("node:crypto");

process.env.JWT_SECRET = "synthetic-verification-test-secret";
process.env.DIDIT_ENABLED = "false";

// Prevent external provider requests.
const originalFetch = global.fetch;

global.fetch = async () => {
  throw new Error("External network requests prohibited.");
};

const accounts = {
  "9001": { id: "9001", role: "tutor", account_status: "active", session_version: 0 },
  "9002": { id: "9002", role: "tutor", account_status: "active", session_version: 0 },
  "9003": { id: "9003", role: "student", account_status: "active", session_version: 0 },
  "9004": { id: "9004", role: "tutor", account_status: "suspended", session_version: 0 },
  "9005": { id: "9005", role: "admin", admin_tier: "super_admin", email_verified_at: "2026-01-01", account_status: "active", session_version: 0 },
};

const record = {
  id: "101",
  verification_type: "identity",
  provider: "didit",
  environment: "test",
  status: "pending",
  currently_verified: false,
};

let calls = 0;
let mode = "created";

// Replace dependencies only inside this test process.
function mockModule(path, exports) {
  const filename = require.resolve(path);

  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports,
  };
}

mockModule("../src/config/db", {
  async query(sql, params) {
    if (sql.trimStart().startsWith("UPDATE public.admin_mfa_sessions")) return { rowCount: 1 };
    const account = accounts[String(params[0])];
    return { rows: account ? [account] : [] };
  },
});

mockModule("../src/services/tutorVerificationService", {
  async listTutorVerifications(userId) {
    return userId === "9001" ? [record] : [];
  },

  async getTutorVerification(userId, id) {
    if (!/^[1-9][0-9]*$/.test(id)) {
      throw Object.assign(new Error("Invalid ID"), {
        statusCode: 400,
      });
    }

    return userId === "9001" && id === "101"
      ? { ...record, documents: [] }
      : null;
  },
});

mockModule("../src/services/diditOrchestrationService", {
  async startDiditVerification(userId) {
    calls++;

    assert.equal(userId, "9001");

    if (mode === "disabled") {
      throw Object.assign(new Error("Disabled"), {
        statusCode: 503,
      });
    }

    if (mode === "uncertain") {
      throw Object.assign(
        new Error("PRIVATE_PROVIDER_INFORMATION"),
        {
          statusCode: 503,
          code: "VERIFICATION_RECONCILIATION_REQUIRED",
        }
      );
    }

    if (mode === "unexpected") {
      throw new Error("PRIVATE_DATABASE_INFORMATION");
    }

    if (mode === "processing") {
      throw Object.assign(new Error("Processing"), {
        statusCode: 409,
        code: "VERIFICATION_ALREADY_PROCESSING",
      });
    }

    if (mode === "continuation-changed") {
      throw Object.assign(
        new Error("PRIVATE_DATABASE_INFORMATION"),
        {
          statusCode: 409,
          code: "VERIFICATION_CONTINUATION_CHANGED",
        }
      );
    }

    if (mode === "limited") {
      throw Object.assign(new Error("Rate limited"), {
        statusCode: 429,
      });
    }

    return {
      created: mode === "created",
      verification: {
        id: "101",
        status: "pending",
        creationState: "associated",
      },
      verificationUrl:
        mode === "created" || mode === "continued"
          ? "https://verify.didit.me/session/synthetic-test"
          : null,
      sessionToken: "PRIVATE_SESSION_TOKEN",
    };
  },
});

const router = require("../src/routes/tutorVerificationRoutes");

const app = express();

app.use(express.json());
app.use("/api/tutor-verifications", router);

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", resolve);
    server.once("error", reject);
  });

  baseUrl =
    `http://127.0.0.1:${server.address().port}` +
    "/api/tutor-verifications";
});

after(async () => {
  global.fetch = originalFetch;

  await new Promise((resolve) => {
    server.close(resolve);
  });
});

function token(userId, role = "tutor", sessionVersion) {
  return jwt.sign(
    { userId, role, sessionVersion: role === "admin" ? sessionVersion ?? 0 : sessionVersion },
    role === "admin" ? createHmac("sha256", process.env.JWT_SECRET).update("tulinkup:admin-mfa-session:v2").digest() : process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "5m", jwtid: randomUUID() }
  );
}

async function request(path, options = {}) {
  const headers = {};

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await originalFetch(baseUrl + path, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined
      ? undefined
      : JSON.stringify(options.body),
  });

  return {
    status: response.status,
    cache: response.headers.get("cache-control"),
    body: await response.json(),
  };
}

const tutor = token("9001");

test("Unauthenticated list returns 401", async () => {
  assert.equal((await request("/")).status, 401);
});

test("Unauthenticated details return 401", async () => {
  assert.equal((await request("/101")).status, 401);
});

test("Unauthenticated start returns 401", async () => {
  const previous = calls;

  const result = await request("/identity/start", {
    method: "POST",
  });

  assert.equal(result.status, 401);
  assert.equal(calls, previous);
});

test("Invalid token returns 401", async () => {
  assert.equal(
    (await request("/", { token: "invalid" })).status,
    401
  );
});

for (const [id, role] of [
  ["9003", "student"],
  ["9005", "admin"],
  ["9004", "tutor"],
]) {
  test(`Restricted account ${id} cannot access verification`, async () => {
    const credential = token(id, role);

    for (const path of ["/", "/101", "/identity/start"]) {
      const result = await request(path, {
        token: credential,
        method: path === "/identity/start" ? "POST" : "GET",
      });

      assert.equal(result.status, 403);
    }
  });
}

test("Changed account role returns 403", async () => {
  const result = await request("/", {
    token: token("9003", "tutor"),
  });

  assert.equal(result.status, 403);
});

test("Missing account returns 401", async () => {
  assert.equal(
    (await request("/", { token: token("9999") })).status,
    401
  );
});

test("Tutor retrieves own verification history", async () => {
  const result = await request("/", { token: tutor });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body.verifications, [record]);
  assert.equal(result.cache, "no-store");
});

test("Tutor retrieves own verification details", async () => {
  const result = await request("/101", { token: tutor });

  assert.equal(result.status, 200);
  assert.equal(result.body.verification.id, "101");
  assert.equal(result.cache, "no-store");
});

test("Another tutor cannot retrieve private verification", async () => {
  const result = await request("/101", {
    token: token("9002"),
  });

  assert.equal(result.status, 404);
});

test("Another tutor receives only their own history", async () => {
  const result = await request("/", {
    token: token("9002"),
  });

  assert.deepEqual(result.body.verifications, []);
});

test("Invalid verification ID returns 400", async () => {
  const result = await request("/invalid", { token: tutor });
  assert.equal(result.status, 400);
});

for (const body of [
  { tutorUserId: "9002" },
  { environment: "live" },
  { provider: "stripe_identity" },
  { status: "verified" },
  [],
]) {
  test(`Rejects unexpected body ${JSON.stringify(body)}`, async () => {
    const previous = calls;

    const result = await request("/identity/start", {
      method: "POST",
      token: tutor,
      body,
    });

    assert.equal(result.status, 400);
    assert.equal(calls, previous);
  });
}

test("New verification returns 201 and safe URL", async () => {
  mode = "created";

  const result = await request("/identity/start", {
    method: "POST",
    token: tutor,
    body: {},
  });

  assert.equal(result.status, 201);
  assert.equal(result.body.created, true);
  assert.equal(result.body.environment, "test");
  assert.equal(result.cache, "no-store");

  assert.equal(
    result.body.verificationUrl,
    "https://verify.didit.me/session/synthetic-test"
  );

  assert.equal(
    JSON.stringify(result.body).includes("PRIVATE_SESSION_TOKEN"),
    false
  );
});

test("Existing verification returns 200 without a new URL", async () => {
  mode = "existing";

  const result = await request("/identity/start", {
    method: "POST",
    token: tutor,
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.created, false);
  assert.equal(result.body.verificationUrl, null);
});

test("Existing verification resumes with a safe URL", async () => {
  mode = "continued";

  const result = await request("/identity/start", {
    method: "POST",
    token: tutor,
  });

  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.created, false);
  assert.equal(result.body.environment, "test");
  assert.equal(result.cache, "no-store");

  assert.equal(
    result.body.verificationUrl,
    "https://verify.didit.me/session/synthetic-test"
  );

  assert.equal(
    JSON.stringify(result.body).includes("PRIVATE_SESSION_TOKEN"),
    false
  );
});

test("Changed continuation returns a controlled conflict", async () => {
  mode = "continuation-changed";

  const result = await request("/identity/start", {
    method: "POST",
    token: tutor,
  });

  assert.equal(result.status, 409);
  assert.equal(result.cache, "no-store");

  assert.deepEqual(result.body, {
    success: false,
    message:
      "Verification changed during continuation. Refresh your status.",
    code: "VERIFICATION_CONTINUATION_CHANGED",
  });
});

for (const [scenario, status, code] of [
  ["disabled", 503, undefined],
  ["uncertain", 503, "VERIFICATION_RECONCILIATION_REQUIRED"],
  ["unexpected", 503, undefined],
  ["processing", 409, "VERIFICATION_ALREADY_PROCESSING"],
  ["limited", 429, undefined],
]) {
  test(`Handles ${scenario} safely`, async () => {
    mode = scenario;

    const result = await request("/identity/start", {
      method: "POST",
      token: tutor,
    });

    assert.equal(result.status, status);
    assert.equal(result.body.success, false);
    assert.equal(result.body.code, code);
    assert.equal(result.cache, "no-store");

    assert.equal(
      JSON.stringify(result.body).includes("PRIVATE_"),
      false
    );
  });
}


test("Password reset invalidates older authentication tokens", async () => {
  accounts["9001"].session_version = 1;

  try {
    const expired = await request("/", { token: tutor });
    assert.equal(expired.status, 401);

    const current = await request("/", {
      token: token("9001", "tutor", 1)
    });
    assert.equal(current.status, 200);
  } finally {
    accounts["9001"].session_version = 0;
  }
});

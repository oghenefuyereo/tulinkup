"use strict";

const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

Object.assign(process.env, {
  GOOGLE_CLIENT_ID: "synthetic-client-id",
  GOOGLE_CLIENT_SECRET: "synthetic-client-secret",
  GOOGLE_REDIRECT_URI:
    "https://tulinkup.example/api/auth/google/callback",
  OAUTH_INTERNAL_SECRET: "synthetic-internal-secret"
});

const { OAuth2Client } = require("google-auth-library");

const originalGetToken =
  OAuth2Client.prototype.getToken;

const originalVerifyIdToken =
  OAuth2Client.prototype.verifyIdToken;

function blockNetwork() {
  OAuth2Client.prototype.getToken = async () => {
    throw new Error("Real token exchange prohibited.");
  };

  OAuth2Client.prototype.verifyIdToken = async () => {
    throw new Error("Real identity verification prohibited.");
  };

  global.fetch = async () => {
    throw new Error("Real network requests prohibited.");
  };
}

blockNetwork();

const {
  createGoogleClient,
  createOAuthChallenge,
  createAuthorizationUrl,
  verifyGoogleIdentity
} = require("../src/services/googleOAuthService");

const {
  requireOAuthInternal
} = require("../src/middleware/oauthInternalMiddleware");

const verifier = "a".repeat(43);

const validProfile = {
  sub: "synthetic-google-user",
  email: "Student@Example.com",
  email_verified: true,
  name: "Synthetic Student"
};

function mockGoogle(profile, tokens = {
  id_token: "synthetic-id-token"
}) {
  OAuth2Client.prototype.getToken = async (options) => {
    assert.equal(options.code, "synthetic-code");
    assert.equal(options.codeVerifier, verifier);

    return { tokens };
  };

  OAuth2Client.prototype.verifyIdToken =
    async (options) => {
      assert.equal(
        options.idToken,
        "synthetic-id-token"
      );

      assert.equal(
        options.audience,
        process.env.GOOGLE_CLIENT_ID
      );

      return {
        getPayload: () => profile
      };
    };
}

afterEach(() => {
  process.env.GOOGLE_CLIENT_ID =
    "synthetic-client-id";

  process.env.GOOGLE_CLIENT_SECRET =
    "synthetic-client-secret";

  process.env.GOOGLE_REDIRECT_URI =
    "https://tulinkup.example/api/auth/google/callback";

  process.env.OAUTH_INTERNAL_SECRET =
    "synthetic-internal-secret";

  blockNetwork();
});

test("Generates valid OAuth state and PKCE values", () => {
  const challenge = createOAuthChallenge();

  assert.match(challenge.state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge.codeChallenge, /^[A-Za-z0-9_-]{43}$/);

  assert.notEqual(
    challenge.state,
    challenge.codeVerifier
  );
});

test("Generates unique OAuth challenges", () => {
  const challenges = Array.from(
    { length: 100 },
    () => createOAuthChallenge()
  );

  assert.equal(
    new Set(challenges.map(x => x.state)).size,
    100
  );

  assert.equal(
    new Set(challenges.map(x => x.codeVerifier)).size,
    100
  );
});

test("Uses SHA-256 for the PKCE challenge", () => {
  const challenge = createOAuthChallenge();

  const expected = crypto
    .createHash("sha256")
    .update(challenge.codeVerifier)
    .digest("base64url");

  assert.equal(challenge.codeChallenge, expected);
});

test("Generates a secure Google authorization URL", () => {
  const challenge = createOAuthChallenge();

  const url = new URL(
    createAuthorizationUrl(challenge)
  );

  assert.equal(
    url.origin,
    "https://accounts.google.com"
  );

  assert.equal(
    url.searchParams.get("client_id"),
    process.env.GOOGLE_CLIENT_ID
  );

  assert.equal(
    url.searchParams.get("redirect_uri"),
    process.env.GOOGLE_REDIRECT_URI
  );

  assert.equal(
    url.searchParams.get("response_type"),
    "code"
  );

  assert.equal(
    url.searchParams.get("state"),
    challenge.state
  );

  assert.equal(
    url.searchParams.get("code_challenge"),
    challenge.codeChallenge
  );

  assert.equal(
    url.searchParams.get("code_challenge_method"),
    "S256"
  );

  assert.equal(
    url.searchParams.get("access_type"),
    "online"
  );

  assert.equal(
    url.searchParams.get("prompt"),
    "select_account"
  );

  assert.deepEqual(
    url.searchParams.get("scope").split(" ").sort(),
    ["email", "openid", "profile"]
  );

  assert.equal(
    url.searchParams.has("client_secret"),
    false
  );

  assert.equal(
    url.searchParams.has("code_verifier"),
    false
  );
});

for (const name of [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_REDIRECT_URI"
]) {
  test(`Rejects missing ${name}`, () => {
    delete process.env[name];

    assert.throws(
      () => createGoogleClient(),
      /not configured/
    );
  });
}

test("Returns only normalized verified identity fields", async () => {
  mockGoogle({
    ...validProfile,
    privateField: "PRIVATE_TEST_DATA"
  });

  const result = await verifyGoogleIdentity(
    "synthetic-code",
    verifier
  );

  assert.deepEqual(result, {
    provider: "google",
    providerUserId: "synthetic-google-user",
    email: "Student@example.com",
    fullName: "Synthetic Student"
  });
});

test("Credits only verified Google-authoritative addresses", async () => {
  for (const [email, hd, confirmed] of [
    ["fixture@gmail.com", undefined, true],
    ["Fixture@School.Example", "school.example", true],
    ["fixture@school.example", undefined, false],
    ["fixture@school.example", "different.example", false],
  ]) {
    mockGoogle({ ...validProfile, email, hd });
    const identity = await verifyGoogleIdentity("synthetic-code", verifier);
    assert.equal(identity.emailOwnershipConfirmed === true, confirmed);
  }
});

for (const [name, profile] of [
  ["missing profile", null],
  ["missing subject", { ...validProfile, sub: "" }],
  ["missing email", { ...validProfile, email: "" }],
  ["unverified email", {
    ...validProfile,
    email_verified: false
  }],
  ["non-boolean verification", {
    ...validProfile,
    email_verified: "true"
  }]
]) {
  test(`Rejects ${name}`, async () => {
    mockGoogle(profile);

    await assert.rejects(
      () => verifyGoogleIdentity(
        "synthetic-code",
        verifier
      )
    );
  });
}

test("Rejects missing Google ID token", async () => {
  mockGoogle(validProfile, {});

  await assert.rejects(
    () => verifyGoogleIdentity(
      "synthetic-code",
      verifier
    ),
    /identity token is missing/
  );
});

test("Rejects failed Google identity verification", async () => {
  mockGoogle(validProfile);

  OAuth2Client.prototype.verifyIdToken =
    async () => {
      throw new Error("Invalid synthetic identity token");
    };

  await assert.rejects(
    () => verifyGoogleIdentity(
      "synthetic-code",
      verifier
    )
  );
});

for (const code of [
  undefined,
  null,
  "",
  "   ",
  12345
]) {
  test(`Rejects invalid code: ${String(code)}`, async () => {
    await assert.rejects(
      () => verifyGoogleIdentity(code, verifier),
      /Invalid Google authorization request/
    );
  });
}

for (const value of [
  undefined,
  null,
  "",
  "a".repeat(42),
  "a".repeat(129),
  "!".repeat(43)
]) {
  test(`Rejects invalid verifier: ${String(value)}`, async () => {
    await assert.rejects(
      () => verifyGoogleIdentity(
        "synthetic-code",
        value
      ),
      /Invalid Google authorization request/
    );
  });
}

function inspectMiddleware(received) {
  const result = {
    status: 200,
    nextCalled: false,
    headers: {},
    body: null
  };

  const req = {
    get(name) {
      assert.equal(name, "x-oauth-internal-secret");
      return received;
    }
  };

  const res = {
    set(name, value) {
      result.headers[name] = value;
      return this;
    },

    status(code) {
      result.status = code;
      return this;
    },

    json(body) {
      result.body = body;
      return this;
    }
  };

  requireOAuthInternal(req, res, () => {
    result.nextCalled = true;
  });

  return result;
}

for (const secret of [
  undefined,
  "",
  "incorrect",
  "synthetic-internal-secrex"
]) {
  test(`Rejects unauthorized internal secret: ${String(secret)}`, () => {
    const result = inspectMiddleware(secret);

    assert.equal(result.status, 403);
    assert.equal(result.nextCalled, false);
    assert.equal(result.body.success, false);

    assert.equal(
      result.headers["Cache-Control"],
      "no-store"
    );
  });
}

test("Rejects missing internal security configuration", () => {
  delete process.env.OAUTH_INTERNAL_SECRET;

  const result = inspectMiddleware(
    "synthetic-internal-secret"
  );

  assert.equal(result.status, 403);
  assert.equal(result.nextCalled, false);
});

test("Accepts the correct internal secret", () => {
  const result = inspectMiddleware(
    process.env.OAUTH_INTERNAL_SECRET
  );

  assert.equal(result.nextCalled, true);

  assert.equal(
    result.headers["Cache-Control"],
    "no-store"
  );
});

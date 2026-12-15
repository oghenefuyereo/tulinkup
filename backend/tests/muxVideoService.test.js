const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  createMuxVideoService,
  MuxApiError
} = require("../src/services/muxVideoService");

const { privateKey, publicKey } =
  crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048
  });

const pem = privateKey.export({
  type: "pkcs8",
  format: "pem"
});

const env = {
  MUX_TOKEN_ID: "test-token-id",
  MUX_TOKEN_SECRET: "test-token-secret",
  MUX_SIGNING_KEY_ID: "test-signing-key",
  MUX_SIGNING_PRIVATE_KEY:
    Buffer.from(pem).toString("base64"),
  FRONTEND_URL: "https://tulinkup-staging.vercel.app"
};

const videoId =
  "12345678-1234-1234-1234-123456789abc";

const fixedTime = 1800000000000;

function mockResponse(data, status = 200) {
  return new Response(
    JSON.stringify({ data }),
    {
      status,
      headers: {
        "Content-Type": "application/json"
      }
    }
  );
}

function serviceWith(fetchImpl, overrides = {}) {
  return createMuxVideoService({
    env: { ...env, ...overrides },
    fetchImpl,
    now: () => fixedTime
  });
}

function decodeToken(token) {
  const [header, payload, signature] = token.split(".");

  return {
    header: JSON.parse(
      Buffer.from(header, "base64url").toString()
    ),
    payload: JSON.parse(
      Buffer.from(payload, "base64url").toString()
    ),
    unsigned: `${header}.${payload}`,
    signature: Buffer.from(signature, "base64url")
  };
}

test("Missing credentials are rejected", () => {
  assert.throws(
    () => serviceWith(
      async () => {},
      { MUX_TOKEN_SECRET: "" }
    ),
    /Missing configuration/
  );
});

test("Invalid RSA signing keys are rejected", () => {
  assert.throws(
    () => serviceWith(
      async () => {},
      { MUX_SIGNING_PRIVATE_KEY: "invalid" }
    ),
    /Invalid Mux signing private key/
  );
});

test("Invalid frontend origins are rejected", () => {
  assert.throws(
    () => serviceWith(
      async () => {},
      { FRONTEND_URL: "http://unsafe.example.com" }
    ),
    /Invalid frontend origin/
  );
});

test("Direct upload uses secure signed-only settings", async () => {
  const service = serviceWith(async (url, options) => {
    assert.equal(
      url,
      "https://api.mux.com/video/v1/uploads"
    );

    assert.equal(options.method, "POST");

    const body = JSON.parse(options.body);

    assert.equal(
      body.cors_origin,
      env.FRONTEND_URL
    );

    assert.equal(body.timeout, 3600);

    assert.deepEqual(
      body.new_asset_settings.playback_policies,
      ["signed"]
    );

    assert.equal(
      body.new_asset_settings.video_quality,
      "basic"
    );

    assert.equal(
      body.new_asset_settings.passthrough,
      videoId
    );

    assert.equal(
      options.headers.Authorization,
      `Basic ${Buffer.from(
        `${env.MUX_TOKEN_ID}:${env.MUX_TOKEN_SECRET}`
      ).toString("base64")}`
    );

    return mockResponse({
      id: "upload-test",
      url: "https://storage.example.com/upload"
    });
  });

  const result =
    await service.createDirectUpload(videoId);

  assert.equal(result.uploadId, "upload-test");

  assert.equal(
    result.uploadUrl,
    "https://storage.example.com/upload"
  );
});

test("Invalid video identifier is rejected", async () => {
  const service = serviceWith(async () => {
    throw new Error("Unexpected network call");
  });

  await assert.rejects(
    service.createDirectUpload("invalid"),
    /Invalid community video identifier/
  );
});

test("Insecure upload URLs are rejected", async () => {
  const service = serviceWith(async () =>
    mockResponse({
      id: "upload-test",
      url: "http://unsafe.example.com"
    })
  );

  await assert.rejects(
    service.createDirectUpload(videoId),
    MuxApiError
  );
});

test("Signed playback produces valid RSA signatures", () => {
  const service = serviceWith(async () => {
    throw new Error("Unexpected network call");
  });

  const access =
    service.createPlaybackAccess("playback-test");

  const url = new URL(access.playbackUrl);

  assert.equal(url.hostname, "stream.mux.com");

  const decoded =
    decodeToken(url.searchParams.get("token"));

  assert.equal(decoded.header.alg, "RS256");
  assert.equal(decoded.payload.sub, "playback-test");
  assert.equal(decoded.payload.aud, "v");

  assert.equal(
    decoded.payload.kid,
    env.MUX_SIGNING_KEY_ID
  );

  assert.equal(
    decoded.payload.max_resolution,
    "720p"
  );

  assert.equal(
    decoded.payload.exp,
    fixedTime / 1000 + 300
  );

  assert.ok(
    crypto.verify(
      "RSA-SHA256",
      Buffer.from(decoded.unsigned),
      publicKey,
      decoded.signature
    )
  );
});

test("Thumbnail uses a separate signed audience", () => {
  const service = serviceWith(async () => {});

  const access =
    service.createPlaybackAccess("playback-test");

  const url = new URL(access.thumbnailUrl);

  assert.equal(url.hostname, "image.mux.com");

  const decoded =
    decodeToken(url.searchParams.get("token"));

  assert.equal(decoded.payload.aud, "t");

  assert.equal(
    decoded.payload.sub,
    "playback-test"
  );

  assert.ok(
    crypto.verify(
      "RSA-SHA256",
      Buffer.from(decoded.unsigned),
      publicKey,
      decoded.signature
    )
  );

  const playbackToken =
    new URL(access.playbackUrl).searchParams.get("token");

  assert.notEqual(
    playbackToken,
    url.searchParams.get("token")
  );
});

test("Plain PEM signing keys are supported", () => {
  const service = serviceWith(
    async () => {},
    { MUX_SIGNING_PRIVATE_KEY: pem }
  );

  assert.ok(
    service.createPlaybackAccess("playback-test")
      .playbackUrl
  );
});

test("Invalid Mux identifiers block requests", async () => {
  const service = serviceWith(async () => {
    throw new Error("Unexpected network call");
  });

  await assert.rejects(
    service.getAsset("../../invalid"),
    /Invalid Mux resource identifier/
  );
});

test("Upload status retrieval works", async () => {
  const service = serviceWith(async (url, options) => {
    assert.equal(options.method, "GET");

    assert.ok(url.endsWith("/uploads/upload-test"));

    return mockResponse({
      id: "upload-test",
      status: "asset_created",
      asset_id: "asset-test"
    });
  });

  const result = await service.getUpload("upload-test");

  assert.equal(result.status, "asset_created");
  assert.equal(result.asset_id, "asset-test");
});

test("Asset status retrieval works", async () => {
  const service = serviceWith(async (url, options) => {
    assert.equal(options.method, "GET");

    assert.ok(url.endsWith("/assets/asset-test"));

    return mockResponse({
      id: "asset-test",
      status: "ready",
      duration: 60
    });
  });

  const result = await service.getAsset("asset-test");

  assert.equal(result.status, "ready");
  assert.equal(result.duration, 60);
});

test("Missing provider resources are handled", async () => {
  const service = serviceWith(async () =>
    mockResponse({}, 404)
  );

  assert.equal(
    await service.getAsset("missing-asset"),
    null
  );
});

test("Upload cancellation uses the correct API method", async () => {
  const service = serviceWith(async (url, options) => {
    assert.equal(options.method, "PUT");

    assert.ok(
      url.endsWith("/uploads/upload-test/cancel")
    );

    return mockResponse({
      status: "cancelled"
    });
  });

  const result =
    await service.cancelUpload("upload-test");

  assert.equal(result.status, "cancelled");
});

test("Asset deletion uses the correct API method", async () => {
  const service = serviceWith(async (url, options) => {
    assert.equal(options.method, "DELETE");

    assert.ok(url.endsWith("/assets/asset-test"));

    return new Response(null, { status: 204 });
  });

  assert.equal(
    await service.deleteAsset("asset-test"),
    true
  );
});

test("Provider errors do not expose credentials", async () => {
  const service = serviceWith(async () =>
    new Response(
      "Sensitive internal provider details",
      { status: 500 }
    )
  );

  await assert.rejects(
    service.getAsset("asset-test"),
    error => {
      assert.ok(error instanceof MuxApiError);
      assert.equal(error.statusCode, 500);

      assert.equal(
        error.message,
        "Mux provider request failed"
      );

      return true;
    }
  );
});

test("Network errors are safely handled", async () => {
  const service = serviceWith(async () => {
    throw new Error("Private network details");
  });

  await assert.rejects(
    service.getAsset("asset-test"),
    MuxApiError
  );
});

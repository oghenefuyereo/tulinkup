const crypto = require("node:crypto");

const API_BASE = "https://api.mux.com/video/v1";
const UPLOAD_TIMEOUT_SECONDS = 3600;
const PLAYBACK_TOKEN_SECONDS = 300;

function required(env, name) {
  const value = env[name]?.trim();

  if (!value) {
    throw new Error(`Missing configuration: ${name}`);
  }

  return value;
}

function validateId(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(value)
  ) {
    throw new Error("Invalid Mux resource identifier");
  }

  return value;
}

function validateVideoId(value) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  ) {
    throw new Error("Invalid community video identifier");
  }

  return value;
}

function loadPrivateKey(value) {
  try {
    let pem = value.trim().replace(/\\n/g, "\n");

    if (!pem.includes("-----BEGIN")) {
      pem = Buffer.from(pem, "base64").toString("utf8");
    }

    const key = crypto.createPrivateKey(pem);

    if (
      key.asymmetricKeyType !== "rsa" ||
      key.asymmetricKeyDetails.modulusLength < 2048
    ) {
      throw new Error("Invalid RSA key");
    }

    return key;
  } catch {
    throw new Error("Invalid Mux signing private key");
  }
}

function getFrontendOrigin(env) {
  const url = new URL(
    env.FRONTEND_URL || "http://localhost:3000"
  );

  const local =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1";

  if (
    (url.protocol !== "https:" &&
      !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid frontend origin");
  }

  return url.origin;
}

class MuxApiError extends Error {
  constructor(statusCode = null) {
    super("Mux provider request failed");

    this.name = "MuxApiError";
    this.statusCode = statusCode;
  }
}

function createMuxVideoService({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now
} = {}) {
  const tokenId = required(env, "MUX_TOKEN_ID");
  const tokenSecret = required(env, "MUX_TOKEN_SECRET");

  const signingKeyId = validateId(
    required(env, "MUX_SIGNING_KEY_ID")
  );

  const privateKey = loadPrivateKey(
    required(env, "MUX_SIGNING_PRIVATE_KEY")
  );

  const frontendOrigin = getFrontendOrigin(env);

  const authorization = Buffer.from(
    `${tokenId}:${tokenSecret}`,
    "utf8"
  ).toString("base64");

  async function request(
    method,
    path,
    { body, allowNotFound = false } = {}
  ) {
    let response;

    try {
      response = await fetchImpl(`${API_BASE}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Basic ${authorization}`,
          Accept: "application/json",
          ...(body
            ? { "Content-Type": "application/json" }
            : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
    } catch {
      throw new MuxApiError();
    }

    if (response.status === 404 && allowNotFound) {
      return null;
    }

    if (!response.ok) {
      throw new MuxApiError(response.status);
    }

    if (method === "DELETE" || response.status === 204) {
      return true;
    }

    try {
      const result = await response.json();

      if (!result.data || typeof result.data !== "object") {
        throw new Error("Invalid provider response");
      }

      return result.data;
    } catch {
      throw new MuxApiError(response.status);
    }
  }

  async function createDirectUpload(videoId, {course=false}={}) {
    validateVideoId(videoId);

    const upload = await request("POST", "/uploads", {
      body: {
        cors_origin: frontendOrigin,
        timeout: UPLOAD_TIMEOUT_SECONDS,
        new_asset_settings: {
          playback_policies: ["signed"],
          video_quality: "basic",
          max_resolution_tier: "1080p",
          passthrough: course ? "course:" + videoId : videoId
        }
      }
    });

    validateId(upload.id);

    if (typeof upload.url !== "string") {
      throw new MuxApiError();
    }

    const url = new URL(upload.url);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      throw new MuxApiError();
    }

    return {
      uploadId: upload.id,
      uploadUrl: upload.url
    };
  }

  async function getUpload(uploadId) {
    return request(
      "GET",
      `/uploads/${validateId(uploadId)}`,
      { allowNotFound: true }
    );
  }

  async function getAsset(assetId) {
    return request(
      "GET",
      `/assets/${validateId(assetId)}`,
      { allowNotFound: true }
    );
  }

  async function cancelUpload(uploadId) {
    return request(
      "PUT",
      `/uploads/${validateId(uploadId)}/cancel`,
      { allowNotFound: true }
    );
  }

  async function deleteAsset(assetId) {
    return request(
      "DELETE",
      `/assets/${validateId(assetId)}`,
      { allowNotFound: true }
    );
  }

  function signToken(playbackId, audience) {
    validateId(playbackId);

    if (!["v", "t"].includes(audience)) {
      throw new Error("Invalid playback audience");
    }

    const expiresAt =
      Math.floor(now() / 1000) + PLAYBACK_TOKEN_SECONDS;

    const header = {
      alg: "RS256",
      typ: "JWT",
      kid: signingKeyId
    };

    const claims = {
      sub: playbackId,
      aud: audience,
      exp: expiresAt,
      kid: signingKeyId,
      ...(audience === "v"
        ? { max_resolution: "720p" }
        : {})
    };

    const encode = value =>
      Buffer.from(JSON.stringify(value)).toString("base64url");

    const unsigned = `${encode(header)}.${encode(claims)}`;

    const signature = crypto
      .sign("RSA-SHA256", Buffer.from(unsigned), privateKey)
      .toString("base64url");

    return {
      token: `${unsigned}.${signature}`,
      expiresAt
    };
  }

  function createPlaybackAccess(playbackId) {
    const playback = signToken(playbackId, "v");
    const thumbnail = signToken(playbackId, "t");

    return {
      playbackUrl:
        `https://stream.mux.com/${playbackId}.m3u8?token=${playback.token}`,

      thumbnailUrl:
        `https://image.mux.com/${playbackId}/thumbnail.jpg?token=${thumbnail.token}`,

      expiresAt: new Date(
        Math.min(playback.expiresAt, thumbnail.expiresAt) * 1000
      ).toISOString()
    };
  }

  return {
    createDirectUpload,
    getUpload,
    getAsset,
    cancelUpload,
    deleteAsset,
    createPlaybackAccess
  };
}

module.exports = {
  createMuxVideoService,
  MuxApiError
};

"use strict";

const http = require("node:http");

const HOST = "127.0.0.1";
const PORT = 5002;
const BACKEND_PORT = 5001;

const WEBHOOK_PATH =
  "/api/verifications/didit/webhook";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;

// Return controlled responses without exposing internal details.
function respond(res, status, message) {
  if (res.destroyed || res.writableEnded) {
    return;
  }

  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });

  res.end(JSON.stringify({ message }));
}

// Forward only the approved Didit webhook request.
const server = http.createServer((req, res) => {
  if (req.url !== WEBHOOK_PATH) {
    req.resume();
    return respond(res, 404, "Not found.");
  }

  if (req.method !== "POST") {
    req.resume();
    return respond(res, 405, "Method not allowed.");
  }

  const contentType =
    req.headers["content-type"] || "";

  if (
    contentType.split(";")[0].trim().toLowerCase()
      !== "application/json"
  ) {
    req.resume();
    return respond(res, 415, "Unsupported content type.");
  }

  const encoding = req.headers["content-encoding"];

  if (encoding && encoding.toLowerCase() !== "identity") {
    req.resume();
    return respond(res, 415, "Unsupported encoding.");
  }

  const declaredSize = Number(
    req.headers["content-length"] || 0
  );

  if (
    !Number.isSafeInteger(declaredSize) ||
    declaredSize < 0 ||
    declaredSize > MAX_BODY_BYTES
  ) {
    req.resume();
    return respond(res, 413, "Request too large.");
  }

  let receivedBytes = 0;
  let rejected = false;
  const chunks = [];

  // Enforce the request limit before forwarding anything.
  req.on("data", (chunk) => {
    if (rejected) {
      return;
    }

    receivedBytes += chunk.length;

    if (receivedBytes > MAX_BODY_BYTES) {
      rejected = true;
      chunks.length = 0;

      return respond(res, 413, "Request too large.");
    }

    chunks.push(chunk);
  });

  req.on("error", () => {
    rejected = true;
    chunks.length = 0;
    respond(res, 400, "Invalid request.");
  });

  req.on("end", () => {
    if (rejected || res.destroyed) {
      return;
    }

    const body = Buffer.concat(chunks);

    // Forward only required headers.
    const headers = {
      "Content-Type": contentType,
      "Content-Length": body.length,
    };

    const signature = req.headers["x-signature-v2"];

    if (typeof signature === "string") {
      headers["X-Signature-V2"] = signature;
    }

    const upstream = http.request({
      hostname: HOST,
      port: BACKEND_PORT,
      path: WEBHOOK_PATH,
      method: "POST",
      headers,
      timeout: 8000,
    }, (upstreamResponse) => {
      const responseChunks = [];
      let responseBytes = 0;

      upstreamResponse.on("data", (chunk) => {
        responseBytes += chunk.length;

        if (responseBytes > MAX_RESPONSE_BYTES) {
          upstreamResponse.destroy();
          return respond(res, 502, "Invalid backend response.");
        }

        responseChunks.push(chunk);
      });

      upstreamResponse.on("error", () => {
        respond(res, 502, "Backend unavailable.");
      });

      upstreamResponse.on("end", () => {
        if (res.destroyed || res.writableEnded) {
          return;
        }

        res.writeHead(upstreamResponse.statusCode || 502, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });

        res.end(Buffer.concat(responseChunks));
      });
    });

    upstream.on("timeout", () => {
      upstream.destroy();
    });

    upstream.on("error", () => {
      respond(res, 502, "Backend unavailable.");
    });

    res.on("close", () => {
      if (!res.writableEnded) {
        upstream.destroy();
      }
    });

    // Preserve the original request body.
    upstream.end(body);
  });
});

// Apply conservative limits for temporary sandbox testing.
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
server.maxConnections = 20;

server.on("error", () => {
  console.error("Restricted webhook proxy failed.");
  process.exitCode = 1;
});

// Listen only on the local machine.
server.listen(PORT, HOST, () => {
  console.log(`Restricted Didit proxy: http://${HOST}:${PORT}`);
  console.log(`Allowed endpoint: POST ${WEBHOOK_PATH}`);
  console.log("All other endpoints are blocked.");
});

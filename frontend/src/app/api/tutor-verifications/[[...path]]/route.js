import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function jsonResponse(data, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

// Return controlled errors without exposing backend details.
function failure(message, status, code) {
  return jsonResponse({
    success: false,
    message,
    ...(code ? { code } : {}),
  }, status);
}

// Restrict forwarding to the implemented verification endpoints.
function allowedMethod(endpoint) {
  if (endpoint === "" || endpoint === "background") {
    return "GET";
  }

  if (["identity/start", "background/manual/start"].includes(endpoint)) {
    return "POST";
  }

  if (
    /^[1-9]\d{0,18}$/.test(endpoint) &&
    BigInt(endpoint) <= 9223372036854775807n
  ) {
    return "GET";
  }

  return null;
}

// Forward only authenticated and explicitly supported requests.
async function proxyVerification(request, context) {
  try {
    const { path } = await context.params;

    const endpoint = Array.isArray(path)
      ? path.join("/")
      : "";

    const method = allowedMethod(endpoint);

    if (!method) {
      return failure("Verification endpoint not found.", 404);
    }

    if (request.method !== method) {
      return failure("Method not allowed.", 405);
    }

    // Verification endpoints do not accept query parameters.
    if (new URL(request.url).search) {
      return failure("Unexpected query parameters.", 400);
    }

    // Protect cookie-authenticated write operations.
    if (method === "POST") {
      const origin = request.headers.get("origin");
      const fetchSite = request.headers.get("sec-fetch-site");

      const expectedOrigin = new URL(
        process.env.APP_ORIGIN || request.url
      ).origin;

      if (
        !origin ||
        origin !== expectedOrigin ||
        (fetchSite && fetchSite !== "same-origin")
      ) {
        return failure("Invalid request origin.", 403);
      }

      // Starting verification requires no client-supplied data.
      // Empty POST requests may expose a non-null readable stream.
      const contentLength = request.headers.get("content-length");

      if (
        contentLength !== null &&
        !/^0+$/.test(contentLength)
      ) {
        return failure("Unexpected request body.", 400);
      }

      if (request.body !== null) {
        const reader = request.body.getReader();

        let timeoutId;

        const deadline = new Promise((resolve) => {
          timeoutId = setTimeout(
            () => resolve({ timedOut: true }),
            5000
          );
        });

        try {
          while (true) {
            const result = await Promise.race([
              reader.read(),
              deadline
            ]);

            if (result.timedOut) {
              void reader.cancel().catch(() => {});

              return failure("Request body timeout.", 408);
            }

            if (result.done) {
              break;
            }

            if (result.value && result.value.byteLength > 0) {
              void reader.cancel().catch(() => {});

              return failure("Unexpected request body.", 400);
            }
          }
        } finally {
          clearTimeout(timeoutId);
          reader.releaseLock();
        }
      }
    }

    const cookieStore = await cookies();
    const token = cookieStore.get("tulinkup_token")?.value;

    if (!token) {
      return failure("Please log in to continue.", 401);
    }

    const apiBase = (
      process.env.API_URL ||
      "http://localhost:5001"
    ).replace(/\/+$/, "");

    const backendUrl = new URL(
      `${apiBase}/api/tutor-verifications` +
      (endpoint ? `/${endpoint}` : "")
    );

    const response = await fetch(backendUrl, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(
        method === "POST" ? 35000 : 15000
      ),
    });

    const contentType =
      response.headers.get("content-type") || "";

    if (!contentType.includes("application/json")) {
      return failure(
        "Verification temporarily unavailable.",
        502
      );
    }

    const data = await response.json();

    // Preserve only recognized recovery codes.
    const allowedCodes = new Set([
      "VERIFICATION_ALREADY_PROCESSING",
      "VERIFICATION_RECONCILIATION_REQUIRED",
      "VERIFICATION_COMMIT_UNCERTAIN",
      "BACKGROUND_SANDBOX_DISABLED",
    ]);

    if (!response.ok) {
      const messages = {
        400: "Invalid verification request.",
        401: "Please log in to continue.",
        403: "Tutor access required.",
        404: "Verification not found.",
        409: "Verification is already being processed.",
        429: "Too many requests. Please try again later.",
        503: "Verification temporarily unavailable.",
      };

      const status = Object.hasOwn(
        messages, response.status
      ) ? response.status : 502;

      return failure(
        messages[status] ||
          "Verification temporarily unavailable.",
        status,
        allowedCodes.has(data?.code)
          ? data.code
          : undefined
      );
    }

    if (data?.success !== true) {
      return failure("Invalid verification response.", 502);
    }

    return jsonResponse(data, response.status);
  } catch {
    // Never log authentication tokens or verification URLs.
    console.error("TuLinkUp verification proxy failed.");

    return failure(
      "Unable to complete verification request.",
      502
    );
  }
}

export async function GET(request, context) {
  return proxyVerification(request, context);
}

export async function POST(request, context) {
  return proxyVerification(request, context);
}

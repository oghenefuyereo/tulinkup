import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store"
};

const keys = [
  "discoverable",
  "privateAccount",
  "shareAffiliations"
];

function validPreferences(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every(key =>
      Object.hasOwn(value, key) &&
      typeof value[key] === "boolean"
    )
  );
}

function fail(error, status) {
  return NextResponse.json(
    { success: false, error },
    { status, headers }
  );
}

async function readBody(request) {
  const reader = request.body?.getReader();

  if (!reader) return null;

  const chunks = [];
  let bytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > 1024) {
        await reader.cancel().catch(() => {});
        return null;
      }

      chunks.push(Buffer.from(value));
    }

    return JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function forward(method, body) {
  try {
    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in to use Community.", 401);
    }

    const response = await fetch(
      `${API_URL}/api/profile/student/community`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body
            ? { "Content-Type": "application/json" }
            : {})
        },
        ...(body
          ? { body: JSON.stringify(body) }
          : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const status = [400, 401, 403, 429, 503]
        .includes(response.status)
        ? response.status
        : 502;

      return fail("Community preferences unavailable.", status);
    }

    if (data?.success !== true) {
      return fail("Invalid Community response.", 502);
    }

    if (method === "GET" && data.enabled === false) {
      return NextResponse.json({
        success: true,
        enabled: false
      }, { headers });
    }

    if (
      data.enabled !== true ||
      !validPreferences(data.preferences)
    ) {
      return fail("Invalid Community preferences.", 502);
    }

    return NextResponse.json({
      success: true,
      enabled: true,
      preferences: {
        discoverable: data.preferences.discoverable,
        privateAccount: data.preferences.privateAccount,
        shareAffiliations: data.preferences.shareAffiliations
      }
    }, { headers });

  } catch {
    return fail("Community service unavailable.", 502);
  }
}

export async function GET() {
  return forward("GET");
}

export async function PUT(request) {
  try {
    const origin = request.headers.get("origin");

    if (
      !origin ||
      new URL(origin).origin !== new URL(request.url).origin
    ) {
      return fail("Access denied.", 403);
    }
  } catch {
    return fail("Access denied.", 403);
  }

  if (
    request.headers.get("content-type")
      ?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  ) {
    return fail("JSON preferences required.", 415);
  }

  const body = await readBody(request);

  if (!validPreferences(body)) {
    return fail("Invalid Community preferences.", 400);
  }

  return forward("PUT", body);
}

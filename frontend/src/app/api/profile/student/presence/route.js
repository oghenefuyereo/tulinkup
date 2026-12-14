import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store",
};

function fail(error, status) {
  return NextResponse.json(
    { success: false, error },
    { status, headers }
  );
}

async function readPreference(request) {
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
      return fail("Sign in to manage your preferences.", 401);
    }

    const response = await fetch(
      `${API_URL}/api/profile/student/presence`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(body !== undefined
          ? { body: JSON.stringify(body) }
          : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      }
    );

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const status = [400, 401, 403, 429, 503]
        .includes(response.status)
        ? response.status
        : 502;

      return fail("Presence preferences unavailable.", status);
    }

    if (
      result?.success !== true ||
      typeof result.sharePresence !== "boolean"
    ) {
      return fail("Invalid preference response.", 502);
    }

    return NextResponse.json(
      {
        success: true,
        sharePresence: result.sharePresence,
      },
      { headers }
    );
  } catch {
    return fail("Presence service unavailable.", 502);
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
      ?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return fail("JSON preference required.", 415);
  }

  const body = await readPreference(request);

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.sharePresence !== "boolean"
  ) {
    return fail("Invalid preference.", 400);
  }

  return forward("PUT", {
    sharePresence: body.sharePresence,
  });
}

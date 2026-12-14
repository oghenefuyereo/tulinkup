import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store",
};

function fail(message, status) {
  return NextResponse.json(
    { success: false, message },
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

      if (bytes > 4096) {
        await reader.cancel().catch(() => {});
        return null;
      }

      chunks.push(Buffer.from(value));
    }

    const body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return null;
    }

    return body;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function allowedPath(method, path) {
  if (!Array.isArray(path)) return null;

  const endpoint = path.join("/");

  if (method === "GET") {
    if (
      endpoint === "institutions" ||
      endpoint === "memberships" ||
      endpoint === "institution-requests" ||
      endpoint === "volunteer-applications" ||
      endpoint === "volunteer-directory" ||
      endpoint === "volunteer-schedule" ||
      endpoint === "volunteer-booking-slots" ||
      endpoint === "volunteer-bookings" ||
      endpoint === "volunteer-activity" ||
      /^institutions\/[1-9][0-9]{0,18}$/.test(endpoint)
    ) {
      return endpoint;
    }
  }

  if (
    method === "POST" &&
    [
      "institution-requests",
      "volunteer-applications",
      "volunteer-schedule",
      "volunteer-bookings",
      "verification/request",
      "verification/confirm",
    ].includes(endpoint)
  ) {
    return endpoint;
  }

  if (
    method === "POST" &&
    /^memberships\/[1-9][0-9]{0,18}\/leave$/.test(endpoint)
  ) {
    return endpoint;
  }

  if (
    method === "POST" &&
    /^volunteer-applications\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/withdraw$/i
      .test(endpoint)
  ) {
    return endpoint;
  }

  if (
    method === "POST" &&
    /^volunteer-bookings\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/respond$/i
      .test(endpoint)
  ) {
    return endpoint;
  }

  if (
    method === "GET" &&
    /^volunteer-classrooms\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(endpoint)
  ) {
    return endpoint;
  }

  if (
    method === "POST" &&
    /^volunteer-classrooms\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(start|join|end)$/i.test(endpoint)
  ) {
    return endpoint;
  }

  return null;
}

async function forward(request, context, method) {
  try {
    const { path } = await context.params;
    const endpoint = allowedPath(method, path);

    if (!endpoint) {
      return fail("Campus endpoint not found.", 404);
    }

    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in to join your campus.", 401);
    }

    if (
      endpoint.startsWith("volunteer-classrooms/") &&
      new URL(request.url).searchParams.size > 0
    ) {
      return fail("Invalid classroom request.", 400);
    }

    let body;

    if (method === "POST") {
      const origin = request.headers.get("origin");

      if (
        !origin ||
        new URL(origin).origin !== new URL(request.url).origin
      ) {
        return fail("Access denied.", 403);
      }

      if (
        request.headers.get("content-type")
          ?.split(";")[0].trim().toLowerCase() !==
        "application/json"
      ) {
        return fail("JSON request required.", 415);
      }

      body = await readBody(request);

      if (!body) {
        return fail("Invalid Campus request.", 400);
      }
    }

    const url = new URL(
      `${API_URL.replace(/\/+$/, "")}/api/profile/campus/${endpoint}`
    );

    if (
      method === "GET" &&
      ["volunteer-booking-slots", "volunteer-bookings", "volunteer-activity"].includes(endpoint)
    ) {
      const params = new URL(request.url).searchParams;

      const allowed = endpoint === "volunteer-booking-slots"
        ? ["applicationId", "date", "duration"]
        : ["page"];

      for (const key of params.keys()) {
        if (!allowed.includes(key) ||
            params.getAll(key).length !== 1 ||
            params.get(key).length > 100) {
          return fail("Invalid Campus booking filters.", 400);
        }

        url.searchParams.set(key, params.get(key));
      }
    }

    if (endpoint === "volunteer-directory") {
      const incoming = new URL(request.url).searchParams;

      for (const key of incoming.keys()) {
        if (
          !["institutionId", "search", "page"].includes(key) ||
          incoming.getAll(key).length !== 1
        ) {
          return fail("Invalid directory filters.", 400);
        }
      }

      const institutionId = incoming.get("institutionId");

      if (
        !institutionId ||
        !/^[1-9][0-9]{0,18}$/.test(institutionId)
      ) {
        return fail("Select your verified campus.", 400);
      }

      for (const [key, value] of incoming.entries()) {
        url.searchParams.set(key, value);
      }
    }

    if (endpoint === "institutions") {
      const search = new URL(request.url)
        .searchParams.get("search");

      if (search !== null) {
        if (search.length > 100) {
          return fail("Search is too long.", 400);
        }

        url.searchParams.set("search", search);
      }
    }

    const response = await fetch(url, {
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
      signal: AbortSignal.timeout(25000),
    });

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      const status = [
        400, 401, 403, 404, 409, 415, 429, 503,
      ].includes(response.status)
        ? response.status
        : 502;

      const message =
        status !== 502 &&
        typeof result?.message === "string" &&
        result.message.length <= 250
          ? result.message
          : "Campus service unavailable.";

      return fail(message, status);
    }

    if (result?.success !== true) {
      return fail("Invalid Campus response.", 502);
    }

    return NextResponse.json(result, { headers });
  } catch {
    return fail("Campus service unavailable.", 502);
  }
}

export async function GET(request, context) {
  return forward(request, context, "GET");
}

export async function POST(request, context) {
  return forward(request, context, "POST");
}

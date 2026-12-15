import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store"
};

const kinds = [
  "requests",
  "sent",
  "followers",
  "following"
];

const actions = [
  "request",
  "cancel",
  "accept",
  "decline",
  "unfollow",
  "remove_follower"
];

const activeStatuses = [
  "none",
  "pending",
  "accepted"
];

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function validAction(body) {
  return Boolean(
    body &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    Object.keys(body).length === 2 &&
    validId(body.otherUserId) &&
    actions.includes(body.action)
  );
}

function fail(error, status) {
  return NextResponse.json(
    { success: false, error },
    { status, headers }
  );
}

function cleanStudent(value) {
  if (
    !value ||
    !validId(value.userId) ||
    !["student", "tutor"].includes(value.role) ||
    typeof value.displayName !== "string" ||
    typeof value.privateAccount !== "boolean" ||
    !activeStatuses.includes(value.incomingStatus) ||
    !activeStatuses.includes(value.outgoingStatus) ||
    typeof value.canFollow !== "boolean" ||
    typeof value.canAccept !== "boolean"
  ) {
    throw new Error("Invalid relationship response.");
  }

  return {
    userId: value.userId,
    role: value.role,
    displayName: value.displayName,
    privateAccount: value.privateAccount,
    incomingStatus: value.incomingStatus,
    outgoingStatus: value.outgoingStatus,
    canFollow: value.canFollow,
    canAccept: value.canAccept
  };
}

async function readBody(request) {
  const reader = request.body?.getReader();

  if (!reader) return null;

  let bytes = 0;
  const chunks = [];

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

async function forward(method, query = "", body) {
  try {
    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in to use Community.", 401);
    }

    const response = await fetch(
      `${API_URL}/api/profile/student/community/follows${query}`,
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
      const status = [400, 401, 403, 409, 429, 503]
        .includes(response.status)
        ? response.status
        : 502;

      const messages = {
        400: "Invalid follow request.",
        401: "Please sign in again.",
        403: "This follow action is unavailable.",
        409: "This relationship has changed. Refresh and try again.",
        429: "Follow request unavailable. Please try again later."
      };

      return fail(
        messages[status] || "Community network unavailable.",
        status
      );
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

    if (data.enabled !== true) {
      return fail("Invalid Community response.", 502);
    }

    if (method === "POST") {
      const relationship = data.relationship;

      if (
        !relationship ||
        !validId(relationship.followerId) ||
        !validId(relationship.followedId) ||
        ![
          "pending",
          "accepted",
          "declined",
          "cancelled",
          "unfollowed"
        ].includes(relationship.status)
      ) {
        return fail("Invalid relationship response.", 502);
      }

      return NextResponse.json({
        success: true,
        enabled: true,
        relationship: {
          followerId: relationship.followerId,
          followedId: relationship.followedId,
          status: relationship.status
        }
      }, { headers });
    }

    if (
      !Array.isArray(data.students) ||
      data.students.length > 20 ||
      data.page !== Number(
        new URLSearchParams(query).get("page")
      ) ||
      typeof data.hasMore !== "boolean" ||
      !data.counts
    ) {
      return fail("Invalid follow list.", 502);
    }

    const counts = {};

    for (const kind of kinds) {
      const count = data.counts[kind];

      if (!Number.isSafeInteger(count) || count < 0) {
        return fail("Invalid relationship count.", 502);
      }

      counts[kind] = count;
    }

    return NextResponse.json({
      success: true,
      enabled: true,
      students: data.students.map(cleanStudent),
      counts,
      page: data.page,
      hasMore: data.hasMore
    }, { headers });

  } catch {
    return fail("Community network unavailable.", 502);
  }
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;

  for (const key of params.keys()) {
    if (
      !["kind", "page"].includes(key) ||
      params.getAll(key).length !== 1
    ) {
      return fail("Invalid follow list filters.", 400);
    }
  }

  const kind = params.get("kind") ?? "requests";
  const page = params.get("page") ?? "1";

  if (
    !kinds.includes(kind) ||
    !/^[1-9]\d{0,3}$/.test(page) ||
    Number(page) > 1000
  ) {
    return fail("Invalid follow list filters.", 400);
  }

  const query = new URLSearchParams({ kind, page });

  return forward("GET", `?${query}`);
}

export async function POST(request) {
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
    return fail("JSON request required.", 415);
  }

  const body = await readBody(request);

  if (!validAction(body)) {
    return fail("Invalid follow action.", 400);
  }

  return forward("POST", "", {
    otherUserId: body.otherUserId,
    action: body.action
  });
}

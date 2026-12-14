import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isTrustedAdminOrigin } from "@/lib/adminMutationSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(/\/+$/, "");

const basePath = "/api/admin/campus/volunteer-applications";

const statuses = [
  "all",
  "pending",
  "approved",
  "declined",
  "withdrawn",
  "revoked",
];

const validReasons = {
  approved: ["eligible"],
  declined: [
    "insufficient_information",
    "eligibility_not_met",
    "policy_violation",
  ],
  revoked: [
    "membership_inactive",
    "eligibility_not_met",
    "policy_violation",
  ],
};

function reply(data, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

function fail(error, status) {
  return reply({ success: false, error }, status);
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

async function readDecision(request) {
  const reader = request.body?.getReader();

  if (!reader) return null;

  let size = 0;
  const chunks = [];

  try {
    while (true) {
      const { value, done } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > 2048) {
        await reader.cancel().catch(() => {});
        return null;
      }

      chunks.push(Buffer.from(value));
    }

    const body = JSON.parse(
      Buffer.concat(chunks).toString("utf8")
    );

    const fields = [
      "status",
      "expectedStatus",
      "reason",
    ];

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== fields.length ||
      !fields.every(field => Object.hasOwn(body, field))
    ) {
      return null;
    }

    const validTransition =
      (
        body.expectedStatus === "pending" &&
        ["approved", "declined"].includes(body.status)
      ) ||
      (
        body.expectedStatus === "approved" &&
        body.status === "revoked"
      );

    if (
      !validTransition ||
      !validReasons[body.status]?.includes(body.reason)
    ) {
      return null;
    }

    return {
      status: body.status,
      expectedStatus: body.expectedStatus,
      reason: body.reason,
    };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function responseFailure(status) {
  const messages = {
    400: "Invalid volunteer review request.",
    401: "Your session has expired.",
    403: "Administrator permission required.",
    404: "Volunteer application not found.",
    409: "Application status changed. Refresh before retrying.",
    415: "JSON request required.",
    429: "Too many requests.",
    503: "Unable to confirm the request. Refresh before retrying.",
  };

  return fail(
    messages[status] || "Volunteer administration unavailable.",
    Object.hasOwn(messages, status) ? status : 502
  );
}

async function forward(request, context, method) {
  try {
    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in required.", 401);
    }

    const { path = [] } = await context.params;
    const query = new URL(request.url).searchParams;

    let endpoint = basePath;
    let applicationId;
    let body;
    let kind;

    if (method === "GET" && path.length === 0) {
      if (
        [...query.keys()].some(key => key !== "status") ||
        query.getAll("status").length > 1
      ) {
        return fail("Invalid query parameters.", 400);
      }

      const status = query.get("status") || "pending";

      if (!statuses.includes(status)) {
        return fail("Invalid application status.", 400);
      }

      endpoint += `?status=${encodeURIComponent(status)}`;
      kind = "list";
    } else {
      if (
        path.length !== 2 ||
        !isUuid(path[0]) ||
        query.size !== 0
      ) {
        return fail("Invalid volunteer endpoint.", 404);
      }

      applicationId = path[0].toLowerCase();

      if (
        method === "GET" &&
        path[1] === "review-history"
      ) {
        endpoint += `/${applicationId}/review-history`;
        kind = "history";
      } else if (
        method === "PATCH" &&
        path[1] === "decision"
      ) {
        if (!isTrustedAdminOrigin(request)) {
          return fail("Invalid request origin.", 403);
        }

        if (
          request.headers.get("content-type")
            ?.split(";")[0].trim().toLowerCase() !==
          "application/json"
        ) {
          return fail("JSON request required.", 415);
        }

        body = await readDecision(request);

        if (!body) {
          return fail("Invalid volunteer decision.", 400);
        }

        endpoint += `/${applicationId}/decision`;
        kind = "decision";
      } else {
        return fail("Volunteer endpoint not found.", 404);
      }
    }

    const response = await fetch(API_URL + endpoint, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(body ? {
          "Content-Type": "application/json",
        } : {}),
      },
      ...(body ? {
        body: JSON.stringify(body),
      } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      return responseFailure(response.status);
    }

    const result = await response.json().catch(() => null);

    if (result?.success !== true) {
      return fail(
        "Unable to confirm the request. Refresh before retrying.",
        502
      );
    }

    if (
      kind === "list" &&
      Array.isArray(result.applications)
    ) {
      return reply({
        success: true,
        applications: result.applications,
      });
    }

    if (
      kind === "history" &&
      Array.isArray(result.events)
    ) {
      return reply({
        success: true,
        events: result.events,
      });
    }

    if (
      kind === "decision" &&
      result.application?.applicationId === applicationId &&
      result.application.status === body.status &&
      result.application.decisionReason === body.reason &&
      typeof result.application.reviewedAt === "string" &&
      Number.isFinite(
        Date.parse(result.application.reviewedAt)
      )
    ) {
      return reply({
        success: true,
        application: result.application,
      });
    }

    return fail(
      "Unable to confirm the outcome. Refresh before retrying.",
      502
    );
  } catch {
    return fail(
      "Unable to confirm the request. Refresh before retrying.",
      503
    );
  }
}

export async function GET(request, context) {
  return forward(request, context, "GET");
}

export async function PATCH(request, context) {
  return forward(request, context, "PATCH");
}

import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const reasons = new Set([
  "program_mate",
  "schoolmate",
  "alumni",
  "other_learner"
]);

const statuses = new Set([
  "none",
  "pending",
  "accepted"
]);

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

function respond(body, status = 200, extra = {}) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      ...extra
    }
  });
}

function mapAffiliation(value) {
  if (
    !value ||
    !validId(value.institutionId) ||
    typeof value.institutionName !== "string" ||
    !["student", "alumni"].includes(
      value.affiliationType
    ) ||
    (
      value.programName !== null &&
      typeof value.programName !== "string"
    )
  ) {
    throw new Error("Invalid affiliation.");
  }

  return {
    institutionId: value.institutionId,
    institutionName: value.institutionName,
    programName: value.programName,
    affiliationType: value.affiliationType
  };
}

function mapStudent(value) {
  if (
    !value ||
    !validId(value.userId) ||
    typeof value.displayName !== "string" ||
    typeof value.privateAccount !== "boolean" ||
    typeof value.sameCampus !== "boolean" ||
    typeof value.sameProgram !== "boolean" ||
    typeof value.hasAlumniAffiliation !== "boolean" ||
    !reasons.has(value.recommendationReason) ||
    !Array.isArray(value.affiliations) ||
    value.outgoingStatus !== "none" ||
    !statuses.has(value.incomingStatus) ||
    value.canFollow !== true ||
    typeof value.canAccept !== "boolean" ||
    (
      value.canAccept &&
      value.incomingStatus !== "pending"
    )
  ) {
    throw new Error("Invalid recommendation.");
  }

  return {
    userId: value.userId,
    role: "student",
    displayName: value.displayName,
    privateAccount: value.privateAccount,
    sameCampus: value.sameCampus,
    sameProgram: value.sameProgram,
    hasAlumniAffiliation: value.hasAlumniAffiliation,
    recommendationReason: value.recommendationReason,
    affiliations: value.affiliations.map(mapAffiliation),
    outgoingStatus: value.outgoingStatus,
    incomingStatus: value.incomingStatus,
    canFollow: value.canFollow,
    canAccept: value.canAccept
  };
}

export async function GET(request) {
  const cookieStore = await cookies();

  const token = cookieStore.get(
    "tulinkup_token"
  )?.value;

  if (!token) {
    return respond({
      success: false,
      message: "Authentication required."
    }, 401);
  }

  if (new URL(request.url).searchParams.size > 0) {
    return respond({
      success: false,
      message: "Invalid recommendation parameters."
    }, 400);
  }

  try {
    const upstream = await fetch(
      `${API_URL.replace(/\/+$/, "")}/api/profile/student/community/recommendations`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json"
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!upstream.ok) {
      const allowed = [400, 401, 403, 429, 503];

      const status = allowed.includes(upstream.status)
        ? upstream.status
        : 503;

      return respond({
        success: false,
        message: status === 429
          ? "Too many Community requests. Try again shortly."
          : "Unable to load recommendations."
      }, status, status === 429
        ? { "Retry-After": "60" }
        : {}
      );
    }

    const data = await upstream.json();

    if (
      data?.success === true &&
      data.enabled === false
    ) {
      return respond({
        success: true,
        enabled: false,
        students: []
      });
    }

    if (
      data?.success !== true ||
      data.enabled !== true ||
      !Array.isArray(data.students) ||
      data.students.length > 3
    ) {
      throw new Error("Invalid recommendation response.");
    }

    const students = data.students.map(mapStudent);

    if (
      new Set(students.map(s => s.userId)).size
      !== students.length
    ) {
      throw new Error("Duplicate recommendations.");
    }

    return respond({
      success: true,
      enabled: true,
      students
    });

  } catch {
    return respond({
      success: false,
      message: "Unable to load recommendations."
    }, 503);
  }
}

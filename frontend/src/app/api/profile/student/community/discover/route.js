import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store"
};

const filters = ["all", "campus", "program", "alumni", "learners"];

function fail(error, status) {
  return NextResponse.json(
    { success: false, error },
    {
      status,
      headers: {
        ...headers,
        ...(status === 429
          ? { "Retry-After": "60" }
          : {})
      }
    }
  );
}

function cleanStudent(student) {
  if (
    !student ||
    typeof student.userId !== "string" ||
    !/^[1-9]\d{0,18}$/.test(student.userId) ||
    typeof student.displayName !== "string" ||
    typeof student.privateAccount !== "boolean" ||
    !["none", "pending", "accepted"].includes(
      student.incomingStatus
    ) ||
    !["none", "pending", "accepted"].includes(
      student.outgoingStatus
    ) ||
    typeof student.canFollow !== "boolean" ||
    typeof student.canAccept !== "boolean" ||
    typeof student.sameCampus !== "boolean" ||
    typeof student.sameProgram !== "boolean" ||
    typeof student.hasAlumniAffiliation !== "boolean" ||
    !Array.isArray(student.affiliations)
  ) {
    throw new Error("Invalid student response.");
  }

  const affiliations = student.affiliations.map(item => {
    if (
      !item ||
      typeof item.institutionId !== "string" ||
      typeof item.institutionName !== "string" ||
      !["student", "alumni"].includes(item.affiliationType) ||
      (
        item.programName !== null &&
        typeof item.programName !== "string"
      )
    ) {
      throw new Error("Invalid affiliation response.");
    }

    return {
      institutionId: item.institutionId,
      institutionName: item.institutionName,
      programName: item.programName,
      affiliationType: item.affiliationType
    };
  });

  return {
    userId: student.userId,
    role: "student",
    displayName: student.displayName,
    privateAccount: student.privateAccount,
    incomingStatus: student.incomingStatus,
    outgoingStatus: student.outgoingStatus,
    canFollow: student.canFollow,
    canAccept: student.canAccept,
    sameCampus: student.sameCampus,
    sameProgram: student.sameProgram,
    hasAlumniAffiliation: student.hasAlumniAffiliation,
    affiliations
  };
}

export async function GET(request) {
  try {
    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in to use Community.", 401);
    }

    const input = new URL(request.url).searchParams;

    for (const key of input.keys()) {
      if (
        !["filter", "q", "page"].includes(key) ||
        input.getAll(key).length !== 1
      ) {
        return fail("Invalid discovery filters.", 400);
      }
    }

    const filter = input.get("filter") ?? "all";
    const q = input.get("q") ?? "";
    const page = input.get("page") ?? "1";

    if (
      !filters.includes(filter) ||
      q.length > 100 ||
      !/^[1-9]\d{0,3}$/.test(page) ||
      Number(page) > 1000
    ) {
      return fail("Invalid discovery filters.", 400);
    }

    const query = new URLSearchParams({
      filter,
      q: q.trim(),
      page
    });

    const response = await fetch(
      `${API_URL}/api/profile/student/community/discover?${query}`,
      {
        headers: {
          Authorization: `Bearer ${token}`
        },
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

      return fail(
        status === 429
          ? "Too many searches. Please try again shortly."
          : "Unable to discover students.",
        status
      );
    }

    if (data?.success !== true) {
      return fail("Invalid discovery response.", 502);
    }

    if (data.enabled === false) {
      return NextResponse.json({
        success: true,
        enabled: false
      }, { headers });
    }

    if (
      data.enabled !== true ||
      !Array.isArray(data.students) ||
      data.students.length > 20 ||
      data.page !== Number(page) ||
      typeof data.hasMore !== "boolean"
    ) {
      return fail("Invalid discovery response.", 502);
    }

    return NextResponse.json({
      success: true,
      enabled: true,
      students: data.students.map(cleanStudent),
      page: data.page,
      hasMore: data.hasMore
    }, { headers });

  } catch {
    return fail("Community discovery unavailable.", 502);
  }
}

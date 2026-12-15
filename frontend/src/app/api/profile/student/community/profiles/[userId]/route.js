import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const API_URL =
  process.env.API_URL || "http://localhost:5001";

const headers = {
  "Cache-Control": "private, no-store"
};

function validId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= 9223372036854775807n
  );
}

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

export async function GET(request, { params }) {
  try {
    const { userId } = await params;

    if (!validId(userId)) {
      return fail("Invalid profile request.", 400);
    }

    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return fail("Sign in to view Community profiles.", 401);
    }

    const response = await fetch(
      `${API_URL}/api/profile/student/community/profiles/${userId}`,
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
      const status = [400, 401, 403, 404, 429, 503]
        .includes(response.status)
        ? response.status
        : 502;

      return fail(
        status === 429
          ? "Too many profile requests. Please try again shortly."
          : "Community profile unavailable.",
        status
      );
    }

    const profile = data?.profile;

    if (
      data?.success !== true ||
      !profile ||
      profile.userId !== userId ||
      !["student", "tutor"].includes(profile.role) ||
      typeof profile.displayName !== "string" ||
      typeof profile.privateAccount !== "boolean" ||
      typeof profile.canViewDetails !== "boolean" ||
      typeof profile.hasAcceptedRelationship !== "boolean" ||
      !["none", "pending", "accepted"].includes(
        profile.incomingStatus
      ) ||
      !["none", "pending", "accepted"].includes(
        profile.outgoingStatus
      ) ||
      typeof profile.canFollow !== "boolean" ||
      typeof profile.canAccept !== "boolean" ||
      !Array.isArray(profile.affiliations)
    ) {
      return fail("Invalid Community profile.", 502);
    }

    const affiliations = profile.affiliations.map(item => {
      if (
        !item ||
        !validId(item.institutionId) ||
        typeof item.institutionName !== "string" ||
        !["student", "alumni"].includes(item.affiliationType) ||
        (
          item.programName !== null &&
          typeof item.programName !== "string"
        )
      ) {
        throw new Error("Invalid affiliation.");
      }

      return {
        institutionId: item.institutionId,
        institutionName: item.institutionName,
        programName: item.programName,
        affiliationType: item.affiliationType
      };
    });

    let details = null;
    let counts = null;

    if (profile.canViewDetails) {
      if (
        (
          profile.privateAccount &&
          profile.outgoingStatus !== "accepted"
        ) ||
        typeof profile.details?.biography !== "string" ||
        typeof profile.details?.learningInterests !== "string" ||
        !Number.isSafeInteger(profile.counts?.followers) ||
        profile.counts.followers < 0 ||
        !Number.isSafeInteger(profile.counts?.following) ||
        profile.counts.following < 0
      ) {
        return fail("Invalid profile details.", 502);
      }

      details = {
        biography: profile.details.biography,
        learningInterests: profile.details.learningInterests
      };

      counts = {
        followers: profile.counts.followers,
        following: profile.counts.following
      };
    } else if (
      profile.details !== null ||
      profile.counts !== null
    ) {
      return fail("Invalid private profile response.", 502);
    }

    return NextResponse.json({
      success: true,
      profile: {
        userId,
        role: profile.role,
        displayName: profile.displayName,
        privateAccount: profile.privateAccount,
        canViewDetails: profile.canViewDetails,
        hasAcceptedRelationship:
          profile.hasAcceptedRelationship,
        incomingStatus: profile.incomingStatus,
        outgoingStatus: profile.outgoingStatus,
        canFollow: profile.canFollow,
        canAccept: profile.canAccept,
        affiliations,
        details,
        counts
      }
    }, { headers });

  } catch {
    return fail("Community profile unavailable.", 502);
  }
}

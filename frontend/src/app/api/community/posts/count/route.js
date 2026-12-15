import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(/\/+$/, "");

function respond(body, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    },
  });
}

export async function GET(request) {
  try {
    const token = (await cookies())
      .get("tulinkup_token")?.value;

    if (!token) {
      return respond({ success: false }, 401);
    }

    const params = new URL(request.url).searchParams;
    const authorId = params.get("authorId");

    if (
      [...params.keys()].some(key => key !== "authorId") ||
      params.getAll("authorId").length !== 1 ||
      !authorId ||
      !/^[1-9][0-9]{0,18}$/.test(authorId) ||
      BigInt(authorId) > 9223372036854775807n
    ) {
      return respond({ success: false }, 400);
    }

    const response = await fetch(
      `${API_URL}/api/community/posts/count?${params}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!response.ok) {
      return respond({ success: false }, response.status);
    }

    const data = await response.json();

    if (
      data.success !== true ||
      !Number.isSafeInteger(data.count) ||
      data.count < 0
    ) {
      return respond({ success: false }, 502);
    }

    return respond({
      success: true,
      count: data.count,
    });
  } catch {
    return respond({ success: false }, 503);
  }
}

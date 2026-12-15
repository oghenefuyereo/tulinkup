import { NextResponse } from "next/server";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const API_URL = (
  process.env.API_URL || "http://localhost:5001"
).replace(/\/+$/, "");

function respond(data, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    },
  });
}

export async function GET() {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get("tulinkup_token")?.value;

    if (!token) {
      return respond({ success: false }, 401);
    }

    const response = await fetch(
      `${API_URL}/api/bookings/upcoming-sessions`,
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
      return respond(
        { success: false },
        [401, 403].includes(response.status)
          ? response.status
          : 503
      );
    }

    const data = await response.json();

    if (data.success !== true || !Array.isArray(data.sessions)) {
      return respond({ success: false }, 502);
    }

    return respond({
      success: true,
      sessions: data.sessions.slice(0, 3),
    });
  } catch {
    return respond({ success: false }, 503);
  }
}

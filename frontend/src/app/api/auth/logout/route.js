import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isSameOriginAuthRequest } from "@/lib/authMutationSecurity";

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request) {
  if (!isSameOriginAuthRequest(request)) return reply({ error: "Request not allowed." }, 403);
  try {
    const token = (await cookies()).get("tulinkup_token")?.value;
    if (token) {
      const api = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
      const result = await fetch(api + "/api/auth/logout", {
        method: "POST", headers: { Authorization: "Bearer " + token },
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
      });
      if (!result.ok && result.status !== 401 && result.status !== 403) {
        return reply({ error: "Unable to revoke the session. Try signing out again." }, 503);
      }
    }
    const response = reply({ success: true, message: "Logged out successfully" });
    response.cookies.set("tulinkup_token", "", {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "lax", path: "/", maxAge: 0,
    });
    response.cookies.set("tulinkup_admin_pending", "", {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "strict", path: "/api/auth/admin-mfa", maxAge: 0,
    });
    return response;
  } catch {
    return reply({ error: "Unable to revoke the session. Try signing out again." }, 503);
  }
}

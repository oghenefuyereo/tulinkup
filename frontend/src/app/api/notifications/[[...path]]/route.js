import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(data, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

async function handle(request, { params }) {
  try {
    const { path } = await params;
    const endpoint = Array.isArray(path) ? path.join("/") : "";
    const read = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/read$/.test(endpoint);
    if (new URL(request.url).search || (endpoint !== "" && !read)) return json({ success: false }, 404);
    if (request.method !== (read ? "POST" : "GET")) return json({ success: false }, 405);
    if (read) {
      const expected = new URL(process.env.APP_ORIGIN || request.url).origin;
      const site = request.headers.get("sec-fetch-site");
      if (request.headers.get("origin") !== expected || (site && site !== "same-origin")) {
        return json({ success: false }, 403);
      }
      // The request has no body and carries no client-supplied recipient.
    }
    const token = (await cookies()).get("tulinkup_token")?.value;
    if (!token) return json({ success: false }, 401);
    const base = (process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const response = await fetch(base + "/api/notifications" + (read ? "/" + endpoint : ""), {
      method: request.method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return json({ success: false }, [400,401,403,404,429,503].includes(response.status) ? response.status : 502);
    const data = await response.json();
    if (data?.success !== true) return json({ success: false }, 502);
    if (read) return json({ success: true });
    if (!Array.isArray(data.notifications) || !Number.isSafeInteger(data.unreadCount) || data.unreadCount < 0) return json({ success: false }, 502);
    return json({ success: true, unreadCount: data.unreadCount, notifications: data.notifications.map(({ id, event_type, created_at, read_at, course_id }) => ({ id, event_type, created_at, read_at, course_id })) });
  } catch {
    return json({ success: false, message: "Notifications temporarily unavailable." }, 502);
  }
}

export const GET = handle;
export const POST = handle;

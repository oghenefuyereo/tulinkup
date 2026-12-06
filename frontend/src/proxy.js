import { NextResponse } from "next/server";
import { fetchSessionUser } from "@/lib/session";

const dashboardByRole = new Map([
  ["admin", "/dashboard/admin"],
  ["student", "/dashboard/student"],
  ["tutor", "/dashboard/tutor"],
]);

async function getVerifiedDashboard(request) {
  const token = request.cookies.get("tulinkup_token")?.value;
  if (!token) return;

  try {
    const response = await fetchSessionUser(token);
    if (!response.ok) return;

    const { user } = await response.json();
    return dashboardByRole.get(user?.role);
  } catch {
    // Fail closed when session validation cannot complete.
  }
}

export async function proxy(request) {
  const pathname = request.nextUrl.pathname;
  const dashboard = await getVerifiedDashboard(request);
  const isTutorCreateAlias = pathname === "/dashboard/group-classes/create";

  if (dashboard && (
    pathname === dashboard ||
    pathname.startsWith(dashboard + "/") ||
    (isTutorCreateAlias && dashboard === "/dashboard/tutor")
  )) {
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }

  return NextResponse.redirect(new URL(dashboard ?? "/login", request.url), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export const config = {
  matcher: [
    "/dashboard/admin/:path*",
    "/dashboard/student/:path*",
    "/dashboard/tutor/:path*",
    "/dashboard/group-classes/create",
  ],
};

import { NextResponse } from "next/server";
import { fetchSessionUser } from "@/lib/session";
import { canVisitAdminPage } from "@/lib/adminNavigation";

const dashboardByRole = new Map([
  ["admin", "/dashboard/admin"],
  ["student", "/dashboard/student"],
  ["tutor", "/dashboard/tutor"],
]);

const guestOnlyPages = new Set(["/login", "/register", "/forgot-password"]);
const accountPages = new Set(["/profile", "/messages"]);

async function getVerifiedDashboard(request) {
  const token = request.cookies.get("tulinkup_token")?.value;
  if (!token) return;

  try {
    const response = await fetchSessionUser(token);
    if (!response.ok) return;

    const { user } = await response.json();
    const dashboard = dashboardByRole.get(user?.role);
    if (dashboard) return { dashboard, verificationRequired: user.verificationRequired === true, adminAccess: user.adminAccess };
  } catch {
    // Fail closed when session validation cannot complete.
  }
}

export async function proxy(request) {
  const pathname = request.nextUrl.pathname.replace(/\/$/, "");
  const { dashboard, verificationRequired, adminAccess } = await getVerifiedDashboard(request) ?? {};
  const isTutorCreateAlias = pathname === "/dashboard/group-classes/create";
  const isGuestOnlyPage = guestOnlyPages.has(pathname);
  const isRestrictedAccountPage = accountPages.has(pathname) || pathname.startsWith("/classroom/");

  if (verificationRequired && pathname !== "/forgot-password") {
    return NextResponse.redirect(new URL("/verify-email", request.url), {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  // The three presentation workspaces are shared by personal accounts only.
  const isPersonalWorkspace = /^\/dashboard\/workspace\/(?:learner|educator|professional)$/.test(pathname);
  const canAccessDashboard = dashboard && (
    (isPersonalWorkspace && (dashboard === "/dashboard/student" || dashboard === "/dashboard/tutor")) ||
    pathname === dashboard ||
    (pathname.startsWith(dashboard + "/") &&
      (dashboard !== "/dashboard/admin" || canVisitAdminPage(adminAccess, pathname))) ||
    (isTutorCreateAlias && dashboard === "/dashboard/tutor")
  );

  if (isRestrictedAccountPage || (isGuestOnlyPage
    ? !dashboard || (verificationRequired && pathname === "/forgot-password")
    : canAccessDashboard)) {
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
    "/login",
    "/register",
    "/forgot-password",
    "/profile",
    "/messages",
    "/classroom/:path*",
    "/dashboard/admin/:path*",
    "/dashboard/workspace/:path*",
    "/dashboard/student/:path*",
    "/dashboard/tutor/:path*",
    "/dashboard/group-classes/create",
  ],
};

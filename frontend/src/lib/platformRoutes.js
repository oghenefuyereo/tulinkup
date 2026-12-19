// Authentication pages always use the logo-only layout, regardless of session state.
export function isMinimalAuthRoute(pathname) {
  return typeof pathname === "string" &&
    /^\/(?:login|register|forgot-password|reset-password|verify-email|employers|admin-mfa|accept-admin-invitation|institutions\/(?:partner(?:\/verify)?|onboarding|demo))\/?$/.test(pathname);
}

// Identify the focused conferencing route without changing navigation elsewhere.
export function isMeetingRoomRoute(pathname) {
  return (
    typeof pathname === "string" &&
    /^\/meetings\/[^/]+\/room\/?$/.test(pathname)
  );
}

// Share the platform header without adding feed sidebars to account forms.
export function isAccountEntryPath(pathname) {
  return typeof pathname === "string" &&
    /^\/(?:login|register|forgot-password|reset-password|verify-email|employers|institutions\/dashboard)\/?$/.test(pathname);
}

// Define pages that use the shared TuLinkUp platform layout.
export function isPlatformRoute(pathname) {
  if (typeof pathname !== "string") {
    return false;
  }

  // Use the same header on the homepage and account entry screens.
  if (pathname === "/" || isAccountEntryPath(pathname)) {
    return true;
  }

  // Keep booking and payment pages focused.
  if (
    /^\/tutors\/[^/]+\/book(?:\/|$)/.test(pathname)
  ) {
    return false;
  }

  // Define the main educational platform sections.
  const routes = [
    "/tutors",
    "/group-classes",
    "/meetings",
    "/courses",
    "/campus",
    "/community",
    "/jobs",
    "/messages",
    "/saved",
    "/saved-posts",
    "/profile",
    "/announcements",
  ];

  return routes.some(
    (route) =>
      pathname === route ||
      pathname.startsWith(route + "/")
  );
}

// Determine whether a navigation item is active.
export function isPlatformLinkActive(pathname, href) {
  if (!href || typeof pathname !== "string") {
    return false;
  }

  return (
    pathname === href ||
    (href !== "/" && pathname.startsWith(href + "/"))
  );
}

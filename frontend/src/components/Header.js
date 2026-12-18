
// Enable client-side interactions in this component.
"use client";

// Import React hooks to manage state and load user information.
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useUnreadMessages } from "@/context/UnreadMessagesContext";
import UnreadMessageBadge from "@/components/messaging/UnreadMessageBadge";
import NotificationBell from "@/components/notifications/NotificationBell";

// Import Link for navigation between pages.
import Link from "next/link";

// Import usePathname to detect changes in the current page.
import { usePathname } from "next/navigation";
import { isAccountEntryPath, isMeetingRoomRoute, isPlatformRoute, isMinimalAuthRoute } from "@/lib/platformRoutes";

// Import the icons and logo used in the header.
import { Icon } from "./Icons";
import { Logo } from "./Logo";
import { UserAvatar } from "./UserAvatar";

// Create the main navigation header for TuLinkUp.
import {canUseMeetings} from "@/lib/meetingsClient";

const browseLinks = [
  ["/tutors", "Find a tutor", "search"],
  ["/group-classes", "Group classes", "calendar"],
  ["/courses", "Courses", "courses"],
  ["/campus", "Campus", "campus"],
  ["/community", "Community", "community"],
  ["/jobs", "Jobs", "briefcase"],
];

function AccountMenu({ user, dashboard, logout }) {
  const [expanded, setExpanded] = useState(false);
  const container = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event) {
      if (!container.current?.contains(event.target)) setExpanded(false);
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      setExpanded(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  const close = () => setExpanded(false);
  const row = "flex min-h-11 w-full items-center gap-4 rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-[#f3f6fc] focus-visible:bg-[#edf1fa]";
  const sectionTitle = "px-3 pb-1 pt-2 text-xs font-bold uppercase tracking-wider text-[#566680] lg:hidden";
  const accounts = [
    [dashboard, "Dashboard", "dashboard"],
    ["/profile", "My profile", "user"],
  ];
  if (canUseMeetings(user)) accounts.push(["/meetings", "Meetings", "calendar"]);
  if (user?.role === "student" || user?.role === "tutor") {
    accounts.push(["/profile?view=settings", "Settings", "settings"]);
  }

  return (
    <div ref={container} className="lg:relative">
      <button
        type="button"
        ref={trigger}
        aria-label="Toggle account menu"
        aria-expanded={expanded}
        aria-controls={expanded ? "feed-account-menu" : undefined}
        onClick={() => setExpanded(value => !value)}
        className="flex h-10 min-w-8 items-center justify-center gap-2 rounded-full text-[#173472] hover:bg-[#edf1fa] sm:min-w-10"
      >
        {user && <>
          <span className="hidden lg:flex"><UserAvatar size={40} /></span>
          <Icon name="chevronDown" className={`hidden h-5 w-5 lg:block motion-safe:transition-transform ${expanded ? "rotate-180" : ""}`} />
        </>}
        <Icon name={expanded ? "close" : "menu"} className={user ? "h-5 w-5 lg:hidden" : "h-5 w-5"} />
      </button>
      {expanded && (
        <nav
          id="feed-account-menu"
          aria-label="Account navigation"
          data-member-menu={user ? "" : undefined}
          className="absolute right-3 top-full z-50 mt-2 max-h-[calc(100dvh-9rem)] w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-[#e3e7ef] bg-white p-3 text-[#17233d] shadow-[0_10px_28px_rgba(23,52,114,0.14)] sm:right-6 sm:max-h-[calc(100dvh-6rem)] lg:right-0 lg:mt-6 lg:w-[268px]"
        >
          {user ? <>
            <div className="mb-2 flex items-center gap-3 border-b border-[#e7eaf1] px-2 pb-4 pt-1">
              <UserAvatar size={48} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-extrabold">{user.fullName}</p>
                <p className="mt-1 text-xs font-medium capitalize text-[#566680]">{user.role} account</p>
              </div>
            </div>
            <h2 className={sectionTitle}>Account</h2>
            {accounts.map(([href, label, icon]) => (
              <Link key={href} href={href} onClick={close} className={row}>
                <Icon name={icon} className="h-5 w-5 text-[#173472]" />{label}
              </Link>
            ))}
          </> : (
            <div className="grid gap-2 pb-2">
              <Link href="/login" onClick={close} className="btn-secondary">Log in</Link>
              <Link href="/register" onClick={close} className="btn-primary">Get started</Link>
            </div>
          )}
          <div className={user ? "mt-2 border-t border-[#e7eaf1] pt-1 lg:hidden" : undefined}>
            {user && <h2 className={sectionTitle}>Explore</h2>}
            {browseLinks.map(([href, label, icon]) => (
              <Link key={href} href={href} onClick={close} className={row}>
                {user && <Icon name={icon} className="h-5 w-5 text-[#173472]" />}{label}
              </Link>
            ))}
          </div>
          {user && (
            <div className="mt-2 border-t border-[#e7eaf1] pt-2">
              <button type="button" onClick={logout} className={`${row} text-red-700 hover:bg-red-50`}>
                <Icon name="logout" className="h-5 w-5" />Log out
              </button>
            </div>
          )}
        </nav>
      )}
    </div>
  );
}

export function Header() {
  // Track whether the mobile navigation menu is open.
  const [open, setOpen] = useState(false);

  // Store information about the currently logged-in user.
  const { user, loading, clearUser } = useAuth();
  const { unreadCount } = useUnreadMessages();
  const showMessages = user ? user.role !== "admin" : !loading;

  // Get the current page path.
  const pathname = usePathname();
  const guestEntry = isAccountEntryPath(pathname) && !user;
  const onLogin = pathname === "/login" || pathname === "/login/";

  // Send each user to the dashboard for their account role.
  const dashboards = {
    admin: "/dashboard/admin",
    student: "/dashboard/student",
    tutor: "/dashboard/tutor",
  };

  const dashboard =
    typeof user?.role === "string" &&
    Object.hasOwn(dashboards, user.role)
      ? dashboards[user.role]
      : "/login";

  // Define the main navigation links.
  const links = [
    // Browse available tutors.
    { href: "/tutors", label: "Find a tutor" },

    // Browse available group live classes.
    { href: "/group-classes", label: "Group Classes" },

    // Courses are currently under development.
    { href: "/courses", label: "Courses" },
    { href: "/jobs", label: "Jobs" },

    // Learn how TuLinkUp works.
    { href: "/about", label: "How it works" },


  ];

  // Check whether a navigation link is currently active.
  function isActiveLink(href) {
    // Do not highlight homepage section links based on pathname.
    if (href.includes("#")) {
      return false;
    }

    return (
      pathname === href ||
      pathname.startsWith(`${href}/`)
    );
  }

  // Handle logging the user out of TuLinkUp.
  async function logout() {
    try {
      // Send a logout request to the authentication API.
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });

      // Check whether the logout request was successful.
      if (!response.ok) {
        throw new Error("Unable to log out.");
      }

      // Clear the user's information and close the mobile menu.
      clearUser();
      setOpen(false);

      // Redirect the user to the homepage after logging out.
      window.location.assign("/");
    } catch (error) {
      // Display an error if the logout request fails.
      console.error("Logout error:", error);
      alert("Unable to log out. Please try again.");
    }
  }

  // Use the shared header across platform and dashboard pages.
  const isDashboardRoute =
    pathname === "/dashboard" ||
    pathname.startsWith("/dashboard/");

  if (pathname === "/institutions/dashboard" || pathname === "/institutions/dashboard/") {
    return <header aria-label="TuLinkUp institution header" className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center px-4 sm:px-6"><Logo staticBrand /></div>
    </header>;
  }

  // Authentication pages must never show search, account controls or menus.
  if (isMinimalAuthRoute(pathname)) {
    return (
      <header aria-label="TuLinkUp authentication header" className="border-b border-[#e7eaf1] bg-white">
        <div className="mx-auto flex h-[72px] max-w-[1440px] items-center px-5 sm:px-6">
          {/* Keep login in place, including any job return URL and typed credentials. */}
          {onLogin ? <Logo staticBrand /> : user ? <Logo /> : <Logo href="/login" />}
        </div>
      </header>
    );
  }

  // Employer sign-in uses a dedicated session, including when a personal account is open.
  if (pathname === "/dashboard/employer") {
    return (
      <header className="sticky top-0 z-50 border-b border-slate-200 bg-white">
        <div className="mx-auto flex min-h-16 max-w-[1400px] flex-wrap items-center justify-between gap-3 px-3 py-2 sm:px-6">
          <Logo />
          <span className="border-l border-slate-200 pl-4 text-sm font-semibold text-[#173472]">
            Employer portal
          </span>
        </div>
      </header>
    );
  }

  // Keep only the brand in a meeting room. The room itself provides the back
  // and host controls, so users are not distracted by search or account menus.
  if (isMeetingRoomRoute(pathname)) {
    return (
      <header
        aria-label="TuLinkUp meeting header"
        className="sticky top-0 z-50 border-b border-[#e7eaf1] bg-white/95 backdrop-blur"
      >
        <div className="mx-auto flex h-16 max-w-[1800px] items-center px-3 sm:px-4 lg:px-6">
          <Logo />
        </div>
      </header>
    );
  }

  if (isPlatformRoute(pathname) || isDashboardRoute) {
    return (
      <header
        aria-label="TuLinkUp platform header"
        className="sticky top-0 z-50 border-b border-[#e7eaf1] bg-white/95 backdrop-blur"
      >
        <div className="mx-auto flex min-h-[72px] max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3 py-3 sm:flex-nowrap sm:gap-5 sm:px-6">
          <Logo />

          {/* Search tutors by name, subject, or expertise. */}
          <form
            action="/tutors"
            method="GET"
            role="search"
            className="order-last flex h-11 w-full items-center gap-2 rounded-xl border border-[#e3e7ef] bg-[#f7f9fd] px-3 focus-within:border-[#26469b] sm:order-none sm:min-w-0 sm:max-w-md sm:flex-1"
          >
            <input
              type="search"
              name="q"
              aria-label="Search tutors by name or subject"
              placeholder="Find a tutor"
              maxLength={200}
              className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-sm text-[#17233d] !outline-none !ring-0 !shadow-none focus:!outline-none focus:!ring-0 focus:!shadow-none placeholder:text-[#68758c]"
            />

            <button
              type="submit"
              aria-label="Search tutors"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[#26469b] transition hover:bg-[#e5e9f0]"
            >
              <Icon name="search" className="h-5 w-5" />
            </button>
          </form>

          <div className="flex shrink-0 items-center gap-2 sm:gap-4">
            {guestEntry ? (
              <Link
                href={onLogin ? "/register" : "/login"}
                className="whitespace-nowrap rounded-xl px-2 py-2 text-sm font-bold text-[#26469b] hover:bg-[#edf1fa]"
              >
                {onLogin ? "Get started" : "Log in"}
              </Link>
            ) : (
              <>
                {user ? (
                  <NotificationBell key={String(user.id)} />
                ) : (
                  <Link href="/login" aria-label="Log in to view notifications" title="Notifications" className="grid h-10 w-10 place-items-center rounded-full text-[#26469b]">
                    <Icon name="bell" className="h-5 w-5" />
                  </Link>
                )}

                {/* Private messaging with live unread counts. */}
                {showMessages && (
                  <Link
                    href="/messages"
                    title="Messages"
                    aria-label={
                      unreadCount > 0
                        ? `Messages, ${unreadCount} unread`
                        : "Messages"
                    }
                    className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full text-[#26469b] transition hover:bg-[#edf1fa]"
                  >
                    <Icon name="message" className="h-5 w-5" />

                    <UnreadMessageBadge
                      count={unreadCount}
                      variant="overlay"
                    />
                  </Link>
                )}

              </>
            )}
            <AccountMenu key={pathname + ":" + (user?.id ?? "guest")} user={user} dashboard={dashboard} logout={logout} />
          </div>
        </div>
      </header>
    );
  }

  // Display the main website header.
  return (
    <header className="sticky top-0 z-50 border-b border-[#e7eaf1] bg-white/95 backdrop-blur">
      {/* Organize the logo, navigation links, and account buttons. */}
      <div className="page-wrap flex h-[72px] items-center justify-between gap-4">
        {/* Display the TuLinkUp logo. */}
        <Logo />

        {/* Display the main navigation links on larger screens. */}
        <nav
          aria-label="Main navigation"
          className="hidden items-center gap-4 lg:flex xl:gap-8"
        >
          {links.map((link) => {
            // Determine whether the current link is active.
            const active = isActiveLink(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={
                  pathname === link.href
                    ? "page"
                    : undefined
                }
                className={`nav-link whitespace-nowrap ${
                  active
                    ? "!font-bold !text-[#26469b]"
                    : ""
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Display account-related buttons on larger screens. */}
        <div className="hidden shrink-0 items-center gap-3 lg:flex">
          {/* Show dashboard and logout buttons for logged-in users. */}
          {user ? (
            <>
              {/* Navigate to the user's dashboard. */}
              <Link
                href={dashboard}
                className="btn-secondary py-2.5"
              >
                Dashboard
              </Link>

              {/* Allow the user to log out. */}
              <button
                type="button"
                onClick={logout}
                className="btn-primary py-2.5"
              >
                Log out
              </button>
            </>
          ) : (
            <>
              {/* Display login and registration links for visitors. */}
              <Link
                href="/login"
                className="nav-link whitespace-nowrap px-2"
              >
                Log in
              </Link>

              <Link
                href="/register"
                className="btn-primary whitespace-nowrap py-2.5"
              >
                Get started
              </Link>
            </>
          )}
        </div>

        {/* Allow mobile users to open or close the navigation menu. */}
        <button
          type="button"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#e3e7ef] lg:hidden"
          onClick={() => setOpen((previous) => !previous)}
          aria-label="Toggle navigation"
          aria-expanded={open}
          aria-controls="mobile-header-navigation"
        >
          {/* Change the icon depending on whether the menu is open. */}
          <Icon
            name={open ? "close" : "menu"}
            className="h-5 w-5"
          />
        </button>
      </div>

      {/* Display the mobile navigation menu when it is open. */}
      {open && (
        <div
          id="mobile-header-navigation"
          className="border-t border-[#e7eaf1] bg-white p-5 lg:hidden"
        >
          <nav
            aria-label="Mobile header navigation"
            className="flex flex-col gap-1"
          >
            {/* Display the main navigation links on mobile devices. */}
            {links.map((link) => {
              // Determine whether the current link is active.
              const active = isActiveLink(link.href);

              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  aria-current={
                    pathname === link.href
                      ? "page"
                      : undefined
                  }
                  className={`rounded-xl px-4 py-3 font-semibold ${
                    active
                      ? "bg-[#edf1fa] text-[#26469b]"
                      : "text-[#26334f] hover:bg-[#f5f7fb]"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}

            {/* Show the dashboard link or login link based on authentication. */}
            <Link
              href={user ? dashboard : "/login"}
              onClick={() => setOpen(false)}
              className="rounded-xl px-4 py-3 font-semibold text-[#26334f] hover:bg-[#f5f7fb]"
            >
              {user ? "Dashboard" : "Log in"}
            </Link>

            {/* Provide quick access to group class management. */}
            {user?.role === "student" && (
              <Link
                href="/dashboard/student/group-classes"
                onClick={() => setOpen(false)}
                className="rounded-xl px-4 py-3 font-semibold text-[#26334f] hover:bg-[#f5f7fb]"
              >
                My Group Classes
              </Link>
            )}

            {user?.role === "tutor" && (
              <Link
                href="/dashboard/tutor/group-classes"
                onClick={() => setOpen(false)}
                className="rounded-xl px-4 py-3 font-semibold text-[#26334f] hover:bg-[#f5f7fb]"
              >
                Manage Group Classes
              </Link>
            )}

            {/* Show logout for logged-in users or registration for visitors. */}
            {user ? (
              <button
                type="button"
                onClick={logout}
                className="mt-3 rounded-xl bg-[#26469b] px-4 py-3 text-center font-bold text-white"
              >
                Log out
              </button>
            ) : (
              <Link
                href="/register"
                onClick={() => setOpen(false)}
                className="btn-primary mt-3 text-center"
              >
                Get started
              </Link>
            )}
          </nav>
        </div>
      )}
    </header>
  );
}

// Keep legal links available without restoring the global navigation.
export function AuthFooter() {
  const pathname = usePathname();
  if (!isMinimalAuthRoute(pathname)) return null;
  return (
    <footer className="flex min-h-14 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-[#e7eaf1] bg-white px-4 py-3 text-xs text-[#68758c]">
      <Link href="/terms" className="hover:underline">Terms</Link>
      <Link href="/privacy" className="hover:underline">Privacy</Link>
      <span>© 2026 TuLinkUp</span>
    </footer>
  );
}

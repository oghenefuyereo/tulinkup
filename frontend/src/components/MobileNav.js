
// Enable client-side interactions in this component.
"use client";

// Import Link to navigate between pages.
import Link from "next/link";

// Import usePathname to identify the current page.
import { usePathname } from "next/navigation";
import { isPlatformRoute } from "@/lib/platformRoutes";
import { useAuth } from "@/context/AuthContext";
import { canUseMeetings } from "@/lib/meetingsClient";


// Import the reusable icons used in the navigation.
import { Icon } from "./Icons";

const columns = {
  4: "grid-cols-4",
  5: "grid-cols-5",
  6: "grid-cols-6",
};

// Create the bottom navigation bar for mobile users.
export function MobileNav({ role }) {
  // Get the current page path.
  const pathname = usePathname();
  const { user, loading } = useAuth();
  const accountRole = role ?? user?.role;

  const isAdmin = accountRole === "admin";
  const isTutor = accountRole === "tutor";
  const canManageSessions = isTutor || accountRole === "student";

  // Define the navigation items displayed on mobile devices.
  const dashboardItems = [
    // Link to the TuLinkUp homepage.
    {
      href: "/",
      label: "Home",
      icon: "dashboard",
    },

    // Link to the tutor discovery page.
    {
      href: "/tutors",
      label: "Tutors",
      icon: "book",
    },

    // Link to the public group classes marketplace.
    {
      href: "/group-classes",
      label: "Classes",
      icon: "calendar",
    },

    // Allow students and tutors to manage sessions and group classes.
    ...(canManageSessions ? [
      {
        href: `/dashboard/${accountRole}`,
        label: "Sessions",
        icon: "calendar",
      },
      {
        href: `/dashboard/${accountRole}/group-classes`,
        label: isTutor ? "Manage" : "My Classes",
        icon: "book",
      },
    ] : []),

    // Link to the user's profile page.
    {
      href: "/profile",
      label: "Profile",
      icon: "user",
    },
  ];

  const feedItems = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/tutors", label: "Explore", icon: "dashboard" },
    { href: "/group-classes", label: "Classes", icon: "courses" },
    ...(!loading && canUseMeetings(user) ? [{ href: "/meetings", label: "Meetings", icon: "calendar" }] : [{ href: "/courses", label: "Courses", icon: "book" }]),
    { href: "/profile", label: "Profile", icon: "user" },
  ];

  const isFeedPage = isPlatformRoute(pathname);

  // Profile pages already render the platform bar outside DashboardShell.
  if (role && !isAdmin && isFeedPage) return null;
  const baseItems = isFeedPage || (canManageSessions && pathname.startsWith("/dashboard/"))
    ? feedItems
    : dashboardItems;
  const items = isAdmin
    ? [...baseItems.filter(item => item.href !== "/courses"), { href: "/dashboard/admin", label: "Dashboard", icon: "dashboard" }]
    : baseItems;

  // Find the most specific navigation item matching the current page.
  // This prevents multiple navigation items from being highlighted.
  const activeItem = items
    .filter(
      (item) =>
        pathname === item.href ||
        (item.href !== "/" &&
          pathname.startsWith(`${item.href}/`))
    )
    .sort((a, b) => b.href.length - a.href.length)[0];

  // Display the mobile navigation bar.
  return (
    <nav
      // Provide an accessible name for the navigation.
      aria-label="Mobile navigation"
      data-bottom-nav=""

      // Keep the navigation fixed at the bottom of smaller screens.
      className="mobile-safe fixed inset-x-0 bottom-0 z-40 border-t border-[#e1e6ef] bg-white shadow-[0_-3px_14px_rgba(23,52,114,.04)] lg:hidden"
    >
      <div className={`grid h-[70px] items-center px-1 ${columns[items.length]}`}>
        {/* Create a navigation link for each item. */}
        {items.map((item) => {
          // Check whether this item matches the current page.
          const active = activeItem?.href === item.href;

          return (
            <Link
              // Use the page URL as a unique key.
              key={item.href}

              // Set the destination of the navigation link.
              href={item.href}

              // Identify the active page for accessibility.
              aria-current={
                pathname === item.href
                  ? "page"
                  : active
                    ? "location"
                    : undefined
              }

              // Highlight the active destination in TuLinkUp blue.
              className={`mx-auto flex h-14 w-full min-w-0 max-w-[66px] flex-col items-center justify-center gap-1 rounded-2xl text-center text-[11px] active:bg-[#26469b] active:text-white transition-colors sm:text-xs ${
                active
                  ? "bg-[#26469b] font-semibold text-white"
                  : "font-medium text-[#101e40] hover:bg-slate-100"
              }`}
            >
              {/* Display the icon associated with the navigation item. */}
              <Icon
                name={item.icon}
                className="h-6 w-6 shrink-0"
              />

              {/* Display the navigation label. */}
              <span className="leading-tight">
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

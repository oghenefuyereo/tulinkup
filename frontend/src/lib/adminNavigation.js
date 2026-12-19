// Administrator navigation hierarchy.
export const adminNavigation = [
  {
    id: "overview",
    label: "Overview",
    href: "/dashboard/admin",
  },
  {
    id: "administrators",
    label: "Administrators",
    href: "/dashboard/admin/administrators",
    permission: "super_admin",
  },
  { id: "demos", label: "Institution demos", href: "/dashboard/admin/demos", permission: "demos.access" },
  { id: "partnerships", label: "Institution partnerships", href: "/dashboard/admin/partnerships", permission: "super_admin" },
  ...(process.env.NEXT_PUBLIC_COURSES_ENABLED === "true" ? [{id:"course-moderation",label:"Course moderation",href:"/dashboard/admin/course-moderation",permission:"super_admin"}] : []),
  { id: "reposts", label: "Repost moderation", href: "/dashboard/admin/reposts", permission: "super_admin" },
  { id: "announcements", label: "Announcements", href: "/dashboard/admin/announcements", permission: "super_admin" },
  { id: "tutor-reviews", label: "Tutor reviews", href: "/dashboard/admin/tutor-reviews", permission: "reviews.delete" },
  { id: "employers", label: "Employer approvals", href: "/dashboard/admin/employers", permission: "super_admin" },
  {
    id: "security",
    label: "Account security",
    href: "/dashboard/admin/security",
    permission: "admin_security",
  },
  {
    id: "user-management",
    label: "User management",
    children: [
      {
        id: "tutor-approvals",
        label: "Tutor approvals",
        href: "/dashboard/admin/tutor-approvals",
        permission: "tutors.read",
      },
      ...(process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED === "true"
        ? [{
            id: "campus-volunteers",
            label: "Campus volunteers",
            href: "/dashboard/admin/campus-volunteers",
            permission: "campus_volunteers.read",
          }]
        : []),
      {
        id: "users",
        label: "All users",
        href: "/dashboard/admin/users",
        permission: "users.read",
      },
      {
        id: "students",
        label: "Students",
        href: "/dashboard/admin/students",
        permission: "users.read",
      },
      {
        id: "tutors",
        label: "Tutors",
        href: "/dashboard/admin/tutors",
        permission: "tutors.read",
      },
    ],
  },
  {
    id: "tutoring-activities",
    label: "Tutoring activities",
    children: [
      {
        id: "bookings",
        label: "Bookings",
        href: "/dashboard/admin/bookings",
        permission: "bookings.read",
      },
      {
        id: "group-classes",
        label: "Group classes",
        href: "/dashboard/admin/group-classes",
        permission: "classes.read",
      },
    ],
  },
  {
    id: "platform-management",
    label: "Platform management",
    children: [
      {
        id: "message-reports",
        label: "Message reports",
        href: "/dashboard/admin/message-reports",
        permission: "reports.read",
      },
      {
        id: "audit-logs",
        label: "Audit logs",
        href: "/dashboard/admin/audit-logs",
        permission: "audit.read",
      },
      {
        id: "settings",
        label: "Settings",
        href: "/dashboard/admin/settings",
        permission: "settings.read",
      },
    ],
  },
];

// Recursively process nested administrator navigation.
export function flattenNavigation(items, depth = 0) {
  // Validate the input.
  if (!Array.isArray(items)) {
    throw new TypeError("Navigation items must be an array.");
  }

  // Base case: stop when no navigation items remain.
  if (items.length === 0) {
    return [];
  }

  return items.flatMap(item => {
    const { children = [], ...navigationItem } = item;

    return [
      { ...navigationItem, depth },

      // Recursive case: process the nested children.
      ...flattenNavigation(children, depth + 1),
    ];
  });
}

export function allowedAdminNavigation(access, items = adminNavigation) {
  return items.flatMap(item => {
    if (item.children) {
      const children = allowedAdminNavigation(access, item.children);
      return children.length ? [{ ...item, children }] : [];
    }
    return canUseAdminPermission(access, item.permission) ? [item] : [];
  });
}

export function canUseAdminPermission(access, permission) {
  if (permission === "demos.access") return access?.tier === "super_admin" || access?.permissions?.some(p=>["demos.host","demos.manage"].includes(p));
  if (permission === "campus_volunteers.read") {
    return access?.tier === "super_admin" ||
      (
        access?.permissions?.includes("users.read") &&
        access?.permissions?.includes("tutors.read")
      );
  }
  if (permission === "admin_security") return ["admin", "super_admin"].includes(access?.tier);
  if (permission === "tutors.read" && access?.permissions?.includes("users.read")) return true;
  return !permission || access?.tier === "super_admin" ||
    (permission !== "super_admin" && access?.permissions?.includes(permission));
}

export function canVisitAdminPage(access, pathname) {
  if (pathname === "/dashboard/admin") return true;
  const page = flattenNavigation(adminNavigation).find(item =>
    item.permission && (pathname === item.href || pathname.startsWith(item.href + "/"))
  );
  return Boolean(page && canUseAdminPermission(access, page.permission));
}

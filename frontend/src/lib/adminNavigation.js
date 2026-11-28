// Administrator navigation hierarchy.
export const adminNavigation = [
  {
    id: "overview",
    label: "Overview",
    href: "/dashboard/admin",
  },
  {
    id: "user-management",
    label: "User management",
    children: [
      {
        id: "tutor-approvals",
        label: "Tutor approvals",
        href: "/dashboard/admin/tutor-approvals",
      },
      {
        id: "users",
        label: "All users",
        href: "/dashboard/admin/users",
      },
      {
        id: "students",
        label: "Students",
        href: "/dashboard/admin/students",
      },
      {
        id: "tutors",
        label: "Tutors",
        href: "/dashboard/admin/tutors",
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
      },
      {
        id: "group-classes",
        label: "Group classes",
        href: "/dashboard/admin/group-classes",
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
      },
      {
        id: "audit-logs",
        label: "Audit logs",
        href: "/dashboard/admin/audit-logs",
      },
      {
        id: "settings",
        label: "Settings",
        href: "/dashboard/admin/settings",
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

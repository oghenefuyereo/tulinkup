export function studentCampusNav(enabled, volunteer) {
  if (!enabled) return [];
  return [
    ["courses", "My campuses", "/dashboard/student/campuses"],
    ...(volunteer ? [["user", "Volunteer tutoring", "/dashboard/student/volunteering"]] : []),
    ["book", "Sponsored tutoring", "/dashboard/student/sponsored"],
    ...(volunteer ? [["calendar", "Campus sessions", "/dashboard/student/campus-bookings"]] : []),
  ];
}

export function hasCurrentCampus(memberships) {
  return memberships.some(m => m.affiliationType === "student" && m.institutionEnabled === true);
}

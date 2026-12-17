// An empty partner directory says nothing about verified membership.
export async function sponsoredCampusAccess(partners, loadMemberships) {
  if (!Array.isArray(partners)) throw new Error("Invalid partner response");
  const schools = partners.filter(item => item.member === true);
  if (schools.length) return {kind:"apply", schools};

  const memberships = await loadMemberships();
  if (!Array.isArray(memberships)) throw new Error("Invalid campus response");
  const students = memberships.filter(m => m.affiliationType === "student");
  const active = students.filter(m => m.institutionEnabled === true);
  if (active.length) return {kind:"waiting", campuses:active};
  if (students.length) return {kind:"inactive"};
  return {kind:"join"};
}

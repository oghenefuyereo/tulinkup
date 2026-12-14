import { redirect } from "next/navigation";
import StudentCampusDashboardShell from "@/components/StudentCampusDashboardShell";
import CampusVolunteerApplication from "@/components/campus/CampusVolunteerApplication";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "My volunteer tutoring | TuLinkUp"
};

export default function StudentVolunteeringPage() {
  if (
    process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED !== "true" ||
    process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED !== "true"
  ) {
    redirect("/dashboard/student");
  }

  return (
    <StudentCampusDashboardShell>
      <CampusVolunteerApplication />
    </StudentCampusDashboardShell>
  );
}

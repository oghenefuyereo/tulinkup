import { redirect } from "next/navigation";
import StudentCampusDashboardShell from "@/components/StudentCampusDashboardShell";
import CampusVolunteerBookings from "@/components/campus/CampusVolunteerBookings";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "My Campus Sessions | TuLinkUp"
};

export default function StudentCampusBookingsPage() {
  if (
    process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED !== "true" ||
    process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED !== "true"
  ) {
    redirect("/dashboard/student");
  }

  return (
    <StudentCampusDashboardShell>
      <CampusVolunteerBookings />
    </StudentCampusDashboardShell>
  );
}

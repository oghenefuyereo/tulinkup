import { redirect } from "next/navigation";
import StudentCampusDashboardShell from "@/components/StudentCampusDashboardShell";
import SponsoredTutoring from "@/components/campus/SponsoredTutoring";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sponsored tutoring | TuLinkUp" };

export default function StudentSponsoredPage() {
  if (process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED !== "true") {
    redirect("/dashboard/student");
  }
  return (
    <StudentCampusDashboardShell>
      <SponsoredTutoring />
    </StudentCampusDashboardShell>
  );
}

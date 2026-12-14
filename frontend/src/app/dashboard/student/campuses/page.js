import { redirect } from "next/navigation";
import StudentCampusDashboardShell from "@/components/StudentCampusDashboardShell";
import CampusMembership from "@/components/campus/CampusMembership";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "My campuses | TuLinkUp"
};

export default function StudentCampusesPage() {
  if (process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED !== "true") {
    redirect("/dashboard/student");
  }

  return (
    <StudentCampusDashboardShell>
      <div className="space-y-5">
        <h1 className="text-3xl font-extrabold text-[#173472]">
          My campuses
        </h1>

        <CampusMembership />
      </div>
    </StudentCampusDashboardShell>
  );
}

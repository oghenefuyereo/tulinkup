import Link from "next/link";
import { redirect } from "next/navigation";
import CampusVolunteerApplication from "@/components/campus/CampusVolunteerApplication";

export const metadata = {
  title: "Volunteer Peer Tutoring | TuLinkUp",
};

export default function CampusVolunteerPage() {
  if (
    process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED !== "true"
  ) {
    redirect("/campus");
  }

  return (
    <main className="min-w-0 space-y-5 pb-24 lg:pb-0">
      <Link
        href="/campus"
        className="text-sm font-semibold text-[#26469b] hover:underline"
      >
        ← Back to Campus
      </Link>

      <CampusVolunteerApplication />
    </main>
  );
}

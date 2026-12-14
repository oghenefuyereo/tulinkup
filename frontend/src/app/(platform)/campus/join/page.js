import Link from "next/link";
import { redirect } from "next/navigation";
import CampusMembership from "@/components/campus/CampusMembership";

export const metadata = {
  title: "Join your campus | TuLinkUp",
  description:
    "Find your college or university and verify your institutional email.",
};

export default function CampusJoinPage() {
  if (
    process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED !== "true"
  ) {
    redirect("/campus");
  }

  return (
    <main className="min-w-0 space-y-5 pb-24 lg:pb-0">
      <Link
        href="/campus"
        className="inline-flex items-center text-sm font-semibold text-[#26469b] hover:underline"
      >
        ← Back to Campus
      </Link>

      <CampusMembership />
    </main>
  );
}

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";

import CampusLiveClassroom from "@/components/campus/CampusLiveClassroom";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const API_URL =
  process.env.API_URL || "http://localhost:5001";

export default async function CampusClassroomPage({ params }) {
  const { bookingId } = await params;

  if (!UUID.test(bookingId)) notFound();

  const token = (await cookies()).get("tulinkup_token")?.value;

  if (!token) redirect("/login");

  const response = await fetch(
    `${API_URL.replace(/\/+$/, "")}/api/profile/campus/volunteer-classrooms/${bookingId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    }
  ).catch(() => null);

  if (response?.status === 401) redirect("/login");

  if ([403, 404].includes(response?.status)) notFound();

  const data = await response?.json().catch(() => null);

  if (!response?.ok || data?.success !== true || !data.classroom) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
        <h1 className="text-2xl font-bold text-[#173472]">
          Campus classroom unavailable
        </h1>
        <p role="alert" className="text-slate-600">
          The classroom service is not available right now.
          Please try again later.
        </p>
        <Link
          href="/dashboard/student/campus-bookings"
          className="font-semibold text-[#26469b]"
        >
          Return to Campus sessions
        </Link>
      </main>
    );
  }

  return (
    <CampusLiveClassroom
      key={bookingId}
      bookingId={bookingId}
      initialClassroom={data.classroom}
    />
  );
}

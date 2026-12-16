import MeetingRoom from "@/components/meetings/MeetingRoom";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Meeting room",
  robots: { index: false, follow: false },
};

export default async function Page({ params }) {
  const { meetingId } = await params;

  // A dedicated room: no marketplace, desktop menu or mobile navigation.
  // The shared root header displays a compact TuLinkUp brand on this route.
  return (
    <main aria-label="Meeting room" className="min-h-[calc(100dvh_-_4rem)] bg-[#f7f9fd]">
      <div className="mx-auto w-full max-w-[1800px] px-2 py-3 sm:px-4 lg:px-6">
        <MeetingRoom key={meetingId} meetingId={meetingId} />
      </div>
    </main>
  );
}

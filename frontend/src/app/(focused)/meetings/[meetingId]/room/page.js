import MeetingRoom from "@/components/meetings/MeetingRoom";
import FeedSidebar from "@/components/feed/FeedSidebar";
import { MobileNav } from "@/components/MobileNav";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Meeting room",
  robots: { index: false, follow: false },
};

export default async function Page({ params }) {
  const { meetingId } = await params;

  // Keep the platform's navigation without loading marketplace recommendations
  // or surrounding the live video with unrelated content.
  return (
    <>
      <div className="min-h-screen bg-[#f7f9fd]">
        <div className="mx-auto grid max-w-[1440px] items-start gap-4 px-3 pt-3 pb-28 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-5 lg:px-8 lg:py-5">
          <FeedSidebar />
          <main aria-label="Meeting room" className="min-w-0 @container/platform">
            <MeetingRoom key={meetingId} meetingId={meetingId} />
          </main>
        </div>
      </div>
      <MobileNav />
    </>
  );
}

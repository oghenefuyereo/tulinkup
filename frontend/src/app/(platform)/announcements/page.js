import PlatformAnnouncementFeed from "@/components/PlatformAnnouncementFeed";
export const metadata={title:"Platform announcements | TuLinkUp"};
export default function AnnouncementsPage(){
 return <section className="space-y-4"><h1 className="text-2xl font-extrabold text-[#173472]">Platform announcements</h1><PlatformAnnouncementFeed/></section>;
}

import MeetingDetail from "@/components/meetings/MeetingDetail";
export const metadata={title:"Meeting",robots:{index:false,follow:false}};
export default async function Page({params}){const {meetingId}=await params;return <MeetingDetail key={meetingId} meetingId={meetingId}/>;}

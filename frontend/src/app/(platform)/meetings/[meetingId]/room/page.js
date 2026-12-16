import MeetingRoom from "@/components/meetings/MeetingRoom";
export const metadata={title:"Meeting room",robots:{index:false,follow:false}};
export default async function Page({params}){const {meetingId}=await params;return <MeetingRoom key={meetingId} meetingId={meetingId}/>;}

import BookingPage from "@/components/meetings/BookingPage";
export const metadata={title:"Book an appointment",robots:{index:false,follow:false}};
export default async function Page({params}){const {slug}=await params;return <BookingPage slug={slug}/>;}

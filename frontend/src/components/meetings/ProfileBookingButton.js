"use client";

import Link from "next/link";
import {useAuth} from "@/context/AuthContext";
import {canUseMeetings} from "@/lib/meetingsClient";
import {validMeetingUserId} from "@/lib/meetingsProxyRules.mjs";
import {useMeetingData} from "./MeetingUI";

function HostBooking({userId}){
  const {data}=useMeetingData("/hosts/"+userId+"/booking-page");
  const page=data?.bookingPage;
  return page?.canRequestAppointment?<Link className="btn-primary mt-3" href={"/meetings/book/"+page.slug}>Book an appointment</Link>:null;
}
export default function ProfileBookingButton({userId}){
  const {user,loading}=useAuth();
  return !loading&&canUseMeetings(user)&&String(user.id)!==String(userId)&&validMeetingUserId(String(userId))?<HostBooking key={String(user.id)+":"+userId} userId={userId}/>:null;
}

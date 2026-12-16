"use client";

import {useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {meetingDate,meetingRequest,localDateKey} from "@/lib/meetingsClient";
import {MeetingGate,MeetingHeading,Field,fieldClass,panelClass,muted,titleClass,ErrorNotice,Notice,DurationSelect,useMeetingData} from "./MeetingUI";

export function SlotPicker({path,zone,initialDuration=30,onChoose,action="Confirm appointment"}) {
  const [date,setDate]=useState(()=>zone?localDateKey(zone):"");
  const [duration,setDuration]=useState(initialDuration);
  const [selected,setSelected]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const query=new URLSearchParams({duration:String(duration)});
  if(date)query.set("date",date);
  const result=useMeetingData((date||!zone)?path+"?"+query.toString():null);
  const actualZone=result.data?.timeZone||zone;
  const actualDate=date||result.data?.date||"";
  const selectedSlot=result.data?.slots?.find(slot=>slot.startsAt===selected);
  async function confirm(){
    if(busy||!selectedSlot)return;
    setBusy(true);setError("");
    try{await onChoose(new Date(selectedSlot.startsAt).toISOString(),duration);}
    catch(err){setError(err.message);setSelected(null);result.refresh();}
    finally{setBusy(false);}
  }
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Date in host’s time zone"><input className={fieldClass} type="date" min={actualZone?localDateKey(actualZone):undefined} value={actualDate} onChange={e=>{setDate(e.target.value);setSelected(null);}}/></Field><Field label="Duration"><DurationSelect value={duration} onChange={v=>{setDuration(v);setSelected(null);}}/></Field></div>
    {actualZone&&<p className={muted}>Availability: {actualZone}. Times below are shown in your device’s time zone.</p>}
    {result.loading&&<Notice>Finding available times…</Notice>}
    <ErrorNotice message={result.error||error}/>
    {result.data?.slots?.length===0&&<p className={muted}>No available times on this date. Try another day or duration.</p>}
    <div className="grid gap-2 sm:grid-cols-2">{result.data?.slots?.map(slot=><button key={slot.startsAt} type="button" disabled={busy} aria-pressed={selected===slot.startsAt} onClick={()=>setSelected(slot.startsAt)} className={"rounded-xl border px-3 py-2.5 text-left text-sm font-semibold "+(selected===slot.startsAt?"border-[#26469b] bg-[#26469b] text-white":"border-[#e3e7ef] text-[#173472] hover:border-[#26469b]")}>{meetingDate(slot.startsAt)}</button>)}</div>
    {selectedSlot&&<p className="text-sm font-semibold text-[#173472]">Selected: {meetingDate(selectedSlot.startsAt)} · {duration} minutes · Free</p>}
    <button type="button" className="btn-primary w-full" disabled={!selectedSlot||busy} onClick={confirm}>{busy?"Confirming…":action}</button>
  </div>;
}
function Booking({slug}) {
  const router=useRouter();
  const result=useMeetingData("/book/"+encodeURIComponent(slug));
  const page=result.data?.bookingPage;
  return <div className="space-y-4">
    <MeetingHeading title={page?.title||"Book an appointment"} description={page?"Hosted by "+page.hostName:""}/>
    {result.loading&&<Notice>Loading booking page…</Notice>}
    <ErrorNotice message={result.error}/>
    {page&&<section className={panelClass+" space-y-4"}>
      <div className="flex items-center gap-3"><div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#e8eefb] font-extrabold text-[#26469b]">{page.hostName.slice(0,1).toUpperCase()}</div><div><h2 className={titleClass}>{page.hostName}</h2><p className={muted}>One-on-one video appointment · Free</p></div></div>
      {page.description&&<p className="whitespace-pre-wrap break-words text-sm text-[#263853]">{page.description}</p>}
      {page.isOwner?<div><Notice>This is your booking page. You cannot book yourself.</Notice><Link href="/meetings/settings" className="btn-secondary mt-3">Manage availability</Link></div>:page.canRequestAppointment&&<SlotPicker path={"/book/"+encodeURIComponent(slug)+"/slots"} zone={page.timeZone} onChoose={async(startsAt,durationMinutes)=>{
        const data=await meetingRequest("/book/"+encodeURIComponent(slug)+"/appointments",{method:"POST",body:{hostId:page.hostId,startsAt,durationMinutes}});
        router.push("/meetings/"+data.meeting.meetingId);
      }}/>}
    </section>}
  </div>;
}
export default function BookingPage({slug}) {return <MeetingGate><Booking slug={slug}/></MeetingGate>;}

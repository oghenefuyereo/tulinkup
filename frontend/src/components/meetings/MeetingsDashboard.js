"use client";

import {useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {Icon} from "@/components/Icons";
import {meetingRequest,meetingDate,localInputDate} from "@/lib/meetingsClient";
import {MeetingGate,MeetingHeading,Field,fieldClass,panelClass,muted,titleClass,ErrorNotice,Notice,DurationSelect,Status,useMeetingData} from "./MeetingUI";

function CreateMeeting({type,onClose}) {
  const router=useRouter();
  const [title,setTitle]=useState("");
  const [description,setDescription]=useState("");
  const [mode,setMode]=useState("one_on_one");
  const [start,setStart]=useState(()=>localInputDate(Date.now()+3600000));
  const [duration,setDuration]=useState(30);
  const [capacity,setCapacity]=useState(5);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function submit(e) {
    e.preventDefault();if(busy)return;
    setBusy(true);setError("");
    try {
      const data=await meetingRequest("",{method:"POST",body:{
        title,description,meetingType:type,meetingMode:mode,durationMinutes:duration,maxParticipants:mode==="group"?capacity:2,
        ...(type==="scheduled"?{startsAt:new Date(start).toISOString()}: {})
      }});
      router.push("/meetings/"+data.meeting.meetingId);
    } catch(err) {setError(err.message);setBusy(false);}
  }
  return <form onSubmit={submit} className={panelClass+" grid gap-4"}>
    <div className="flex justify-between items-center"><h2 className={titleClass}>{type==="instant"?"New instant meeting":"Schedule a meeting"}</h2><button type="button" className="text-sm text-[#26469b] font-semibold" onClick={onClose} disabled={busy}>Close</button></div>
    <Field label="Meeting title"><input className={fieldClass} required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
    <Field label="Description (optional)"><textarea className={fieldClass} rows={3} maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Meeting type"><select className={fieldClass} value={mode} onChange={e=>setMode(e.target.value)}><option value="one_on_one">One-on-one</option><option value="group">Group</option></select></Field>
      <Field label="Duration"><DurationSelect value={duration} onChange={setDuration}/></Field></div>
    {mode==="group"&&<Field label="Maximum people (including you)"><input className={fieldClass} type="number" min={3} max={25} required value={capacity} onChange={e=>setCapacity(Number(e.target.value))}/></Field>}
    {type==="scheduled"&&<Field label="Start time (your device’s time zone)"><input type="datetime-local" className={fieldClass} required value={start} onChange={e=>setStart(e.target.value)}/></Field>}
    <ErrorNotice message={error}/><button disabled={busy} className="btn-primary">{busy?"Creating…":"Create meeting"}</button>
  </form>;
}
function Dashboard() {
  const [create,setCreate]=useState(null);
  const [filter,setFilter]=useState("upcoming");
  const [offset,setOffset]=useState(0);
  const result=useMeetingData("?filter="+filter+"&limit=20&offset="+offset);
  return <div className="space-y-4">
    <MeetingHeading title="Meetings" description="Host a conversation, schedule an appointment or meet with your connections." back={null}>
      <Link href="/meetings/settings" className="btn-secondary">Booking settings</Link>
    </MeetingHeading>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <button type="button" onClick={()=>setCreate("instant")} className={panelClass+" flex items-center gap-3 text-left hover:border-[#26469b]"}>
        <span className="rounded-xl bg-[#26469b] p-3 text-white"><Icon name="calendar" className="h-5 w-5"/></span><span><strong className="block text-[#173472]">Meet now</strong><span className={muted}>Start an instant meeting</span></span>
      </button>
      <button type="button" onClick={()=>setCreate("scheduled")} className={panelClass+" flex items-center gap-3 text-left hover:border-[#26469b]"}>
        <span className="rounded-xl bg-[#edf1fa] p-3 text-[#26469b]"><Icon name="calendar" className="h-5 w-5"/></span><span><strong className="block text-[#173472]">Schedule meeting</strong><span className={muted}>Choose a date and time</span></span>
      </button>
    </div>
    {create&&<CreateMeeting key={create} type={create} onClose={()=>setCreate(null)}/>}
    <section className={panelClass+" space-y-4"}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1 rounded-xl bg-[#f0f3f9] p-1" aria-label="Meeting list">
          {["upcoming","history"].map(item=><button key={item} aria-pressed={filter===item} onClick={()=>{setFilter(item);setOffset(0);}} className={"rounded-lg px-3 py-2 text-sm font-semibold capitalize "+(filter===item?"bg-white text-[#173472] shadow-sm":"text-[#68758c]")}>{item}</button>)}
        </div>
        <button className="text-sm font-semibold text-[#26469b]" onClick={result.refresh}>Refresh</button>
      </div>
      {result.loading&&<Notice>Loading meetings…</Notice>}
      <ErrorNotice message={result.error}/>
      {result.data?.meetings?.length===0&&<div className="py-8 text-center"><Icon name="calendar" className="mx-auto mb-3 h-9 w-9 text-[#8192b3]"/><h2 className="font-bold text-[#173472]">No {filter==="upcoming"?"upcoming meetings":"past meetings"}</h2><p className={muted}>{filter==="upcoming"?"Create a meeting or share your booking link.":"Your completed and cancelled meetings appear here."}</p></div>}
      {result.data?.meetings?.map(m=><Link key={m.meetingId} href={"/meetings/"+m.meetingId} className="block rounded-xl border border-[#e3e7ef] p-4 hover:border-[#26469b]">
        <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="min-w-0 break-words font-bold text-[#173472]">{m.title}</h3><Status status={m.participantStatus==="invited"?"invited":m.status}/></div>
        <p className="mt-2 text-sm font-medium text-[#263853]">{meetingDate(m.startsAt)}</p><p className={muted}>{m.isHost?"You are hosting":m.hostName?"Hosted by "+m.hostName:"Participant"} · {m.meetingType==="appointment"?"Appointment":m.meetingMode==="group"?"Group":"One-on-one"}</p>
      </Link>)}
      {(offset>0||result.data?.hasMore)&&<div className="flex justify-between"><button disabled={offset===0||result.loading} className="btn-secondary" onClick={()=>setOffset(v=>Math.max(0,v-20))}>Previous</button><button disabled={!result.data?.hasMore||result.loading} className="btn-secondary" onClick={()=>setOffset(result.data.nextOffset)}>Next</button></div>}
    </section>
  </div>;
}
export default function MeetingsDashboard(){return <MeetingGate><Dashboard/></MeetingGate>;}

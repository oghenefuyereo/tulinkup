"use client";
import Link from "next/link";
import {useState} from "react";
import {courseRequest} from "@/lib/coursesClient";
import {localInput,sessionTime} from "@/lib/courseSessionTime.mjs";

const muted="text-sm leading-6 text-slate-600";
const field="block mt-1 w-full min-w-0 rounded-xl border border-slate-300 bg-white p-2.5 text-sm";
function when(value){
  return new Intl.DateTimeFormat("en-CA",{weekday:"short",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(value));
}
export function ScheduleEditor({session,base,revision,lessonId,disabled,run}){
  const [start,setStart]=useState(()=>session?localInput(new Date(session.startsAt)):"");
  const [minutes,setMinutes]=useState(session?.minutes??60);
  const [error,setError]=useState("");
  if(session?.status==="completed")return <p className={muted}>Live session completed on {when(session.startsAt)}. Attendance is preserved.</p>;
  function save(remove){
    const startsAt=remove?null:sessionTime(start);
    if(!remove&&!startsAt){setError("Choose a future time within 365 days. Check your local clock change.");return;}
    if(remove&&!window.confirm("Remove this session from the draft?"))return;
    setError("");
    void run(signal=>courseRequest(base+"/session",{method:"POST",signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
      body:{revision,lessonId,startsAt,minutes:remove?null:Number(minutes)}}),remove?"Session removed.":"Session saved. Publishing reserves the room.");
  }
  return <form className="space-y-3 rounded-xl border border-blue-100 bg-blue-50 p-4" onSubmit={e=>{e.preventDefault();save(false);}}>
    <h3 className="font-bold text-[#173472]">Live session</h3>
    <p className={muted}>Schedule one session for this lesson. Add another lesson for each additional date.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-sm font-semibold">Start · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        <input type="datetime-local" className={field} required value={start} disabled={disabled} onChange={e=>setStart(e.target.value)}/></label>
      <label className="text-sm font-semibold">Minutes (15–120)<input type="number" min={15} max={120} required className={field} value={minutes} disabled={disabled} onChange={e=>setMinutes(e.target.value)}/></label>
    </div>
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
    <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={disabled}>{session?"Update session":"Schedule session"}</button>
      {session&&<button type="button" disabled={disabled} className="btn-secondary" onClick={()=>save(true)}>Remove session</button>}</div>
  </form>;
}

export function Agenda({items=[],owner=false,draft=false,refresh}){
  if(!items.length)return null;
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-[#173472]">{draft?"Planned sessions":"Live schedule"}</h2>
      {refresh&&<button className="btn-secondary" onClick={refresh}>Refresh schedule</button>}
    </div>
    <p className={muted}>Times are shown in your local time zone. Attend each live session or complete an instructor-approved make-up.</p>
    {items.map(item=><article key={item.lessonId} className="space-y-2 border-t border-slate-200 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h3 className="break-words font-semibold">{item.title}</h3>
          <p className={muted}>{when(item.startsAt)} · {item.minutes} min</p></div>
        <span className="rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold capitalize text-[#26469b]">{item.status}</span>
      </div>
      {!draft&&item.meetingId&&["scheduled","live"].includes(item.status)&&<Link className="btn-primary" href={"/meetings/"+item.meetingId+"/room"}>{item.status==="live"?"Join classroom":"Open classroom"}</Link>}
      {!draft&&item.meetingId&&!owner&&<p className={muted}>{item.attended?"Attendance recorded":item.makeupState==="completed"?"Make-up attendance confirmed":item.makeupState==="scheduled"?"Make-up scheduled":item.makeupState==="requested"?"Make-up requested":item.makeupState==="declined"?"Make-up request declined":item.status==="completed"?"No attendance recorded. You can request a make-up session.":"Attendance is recorded when you join."}</p>}
      {!draft&&owner&&item.roster&&<details><summary className="cursor-pointer text-sm font-semibold text-[#26469b]">Attendance · {item.roster.filter(r=>r.joinedAt).length} of {item.roster.length}</summary>
        <ul className="mt-2 space-y-1">{item.roster.map((r,i)=><li className={muted+" break-words"} key={i}>{r.name} · {r.joinedAt?"Joined "+when(r.joinedAt):"No join recorded"}</li>)}</ul>
      </details>}
    </article>)}
  </section>;
}

"use client";

import {useEffect,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {meetingRequest,meetingDate,MEETINGS_INVITATIONS_ENABLED} from "@/lib/meetingsClient";
import {validMeetingUserId} from "@/lib/meetingsProxyRules.mjs";
import {MeetingGate,MeetingHeading,Field,fieldClass,panelClass,muted,titleClass,ErrorNotice,Notice,Status,useMeetingData} from "./MeetingUI";
import {SlotPicker} from "./BookingPage";
import MeetingInvitationLinks from "./MeetingInvitationLinks";

function InviteForm({onInvite,busy}){
  const [value,setValue]=useState("");
  const [connections,setConnections]=useState([]);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try {
        const results=await Promise.all(["following","followers"].map(kind=>fetch("/api/profile/student/community/follows?kind="+kind+"&page=1",{cache:"no-store",signal:controller.signal}).then(r=>r.json())));
        if(controller.signal.aborted)return;
        const users=new Map();
        for(const result of results)for(const u of (result.students||[])) if(validMeetingUserId(String(u.userId))&&(u.incomingStatus==="accepted"||u.outgoingStatus==="accepted"))users.set(String(u.userId),u.displayName);
        setConnections([...users].map(([id,name])=>({id,name})));
      }catch{/* A profile link can still be used. */}
    }
    void load();return ()=>controller.abort();
  },[]);
  async function submit(e){
    e.preventDefault();setError("");
    let id=value.trim();
    if(!validMeetingUserId(id)){
      try{const url=new URL(id,window.location.origin);const match=url.pathname.match(/^\/community\/([1-9]\d*)\/?$/);id=url.origin===window.location.origin&&match?match[1]:"";}catch{id="";}
    }
    if(!validMeetingUserId(id)){setError("Choose a connection or paste their TuLinkUp community profile link.");return;}
    if(await onInvite(id))setValue("");
  }
  return <form onSubmit={submit} className="grid gap-3">
    {connections.length>0&&<Field label="Choose a connection"><select className={fieldClass} value={connections.some(u=>u.id===value)?value:""} onChange={e=>setValue(e.target.value)}><option value="">Select a person</option>{connections.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
    <Field label="Or paste a community profile link"><input required className={fieldClass} value={value} onChange={e=>setValue(e.target.value)} placeholder="/community/123"/></Field>
    <ErrorNotice message={error}/><button className="btn-primary" disabled={busy}>Send invitation</button>
  </form>;
}
function EditInfo({meeting,onSave,onClose,busy}){
  const [title,setTitle]=useState(meeting.title),[description,setDescription]=useState(meeting.description||"");
  return <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void onSave({title,description});}}>
    <Field label="Title"><input className={fieldClass} required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
    <Field label="Description"><textarea className={fieldClass} maxLength={2000} rows={3} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
    <div className="flex gap-2"><button className="btn-primary" disabled={busy}>Save</button><button type="button" disabled={busy} className="btn-secondary" onClick={onClose}>Cancel</button></div>
  </form>;
}
function Detail({id}){
  const router=useRouter();
  const path="/"+id;
  const data=useMeetingData(path);
  const m=data.data?.meeting;
  const roster=useMeetingData(m?.isHost?path+"/participants":null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [editing,setEditing]=useState(false);
  const [rescheduling,setRescheduling]=useState(false);
  const course=m?.courseId;
  const appointment=m?.meetingType==="appointment";
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return ()=>clearInterval(timer);},[]);
  const future=m?.status==="scheduled"&&Date.parse(m.startsAt)>now;
  const scheduled=m?.status==="scheduled";
  const participant=m?.participantStatus;
  async function action(suffix,method="POST",body={},exit=false){
    if(busy)return false;setBusy(true);setError("");
    try{await meetingRequest(path+suffix,{method,body});if(exit){router.push("/meetings");return true;}data.refresh();roster.refresh();return true;}
    catch(err){setError(err.message);return false;}finally{setBusy(false);}
  }
  function cancel(){
    if(window.confirm(appointment?"Cancel this appointment for both participants?":"Cancel this meeting for everyone?"))void action(appointment?"/appointment-cancel":"/cancel","POST",{},true);
  }
  return <div className="space-y-4">
    <MeetingHeading title={m?.title||"Meeting"} description={m?.isHost?"You are hosting":m?.hostName?"Hosted by "+m.hostName:""}>{m&&<Status status={m.status}/>}</MeetingHeading>
    {data.loading&&<Notice>Loading meeting…</Notice>}<ErrorNotice message={data.error||error}/>
    {m&&<>
      <section className={panelClass+" space-y-4"}>
        <dl className="grid grid-cols-2 gap-4 text-sm"><div><dt className={muted}>Starts</dt><dd className="font-semibold">{meetingDate(m.startsAt)}</dd></div><div><dt className={muted}>Ends</dt><dd className="font-semibold">{meetingDate(m.endsAt)}</dd></div><div><dt className={muted}>Type</dt><dd className="font-semibold">{appointment?"Appointment":m.meetingMode==="group"?"Group meeting":"One-on-one"}</dd></div><div><dt className={muted}>People</dt><dd className="font-semibold">Up to {m.maxParticipants}</dd></div></dl>
        {course&&<Link className="btn-secondary" href={"/courses/"+course}>View course and schedule</Link>}
        {m.description&&<p className="whitespace-pre-wrap break-words text-sm">{m.description}</p>}
        {editing?<EditInfo meeting={m} busy={busy} onClose={()=>setEditing(false)} onSave={async body=>{if(await action("","PATCH",body))setEditing(false);}}/>:null}
        {participant==="invited"&&(scheduled||m.status==="live")&&<div className="rounded-xl border border-[#e3e7ef] p-3 space-y-3"><p className="font-semibold text-[#173472]">You have been invited to this meeting.</p><div className="flex gap-2"><button disabled={busy} className="btn-primary" onClick={()=>action("/respond","POST",{action:"accept"})}>Accept</button><button disabled={busy} className="btn-secondary" onClick={()=>action("/respond","POST",{action:"decline"},true)}>Decline</button></div></div>}
        <div className="flex flex-wrap gap-2">
          {(scheduled||m.status==="live")&&(m.isHost||participant==="accepted")&&<Link className="btn-primary" href={"/meetings/"+id+"/room"}>{m.status==="live"?"Join meeting":"Open meeting room"}</Link>}
          {scheduled&&m.isHost&&!course&&!appointment&&!editing&&<button className="btn-secondary" disabled={busy} onClick={()=>setEditing(true)}>Edit details</button>}
          {future&&appointment&&<button className="btn-secondary" disabled={busy} onClick={()=>setRescheduling(v=>!v)}>{rescheduling?"Close reschedule":"Reschedule"}</button>}
          {!course&&scheduled&&(m.isHost||appointment)&&<button className="btn-secondary text-red-700" disabled={busy} onClick={cancel}>Cancel {appointment?"appointment":"meeting"}</button>}
          {!m.isHost&&!course&&!appointment&&participant==="accepted"&&(scheduled||m.status==="live")&&<button className="btn-secondary" disabled={busy} onClick={()=>{if(window.confirm("Leave this meeting?"))void action("/respond","POST",{action:"leave"},true);}}>Leave meeting</button>}
        </div>
      </section>
      {rescheduling&&future&&appointment&&<section className={panelClass+" space-y-4"}><h2 className={titleClass}>Reschedule appointment</h2><SlotPicker path={path+"/reschedule-slots"} initialDuration={Math.round((Date.parse(m.endsAt)-Date.parse(m.startsAt))/60000)} action="Confirm new time" onChoose={async(startsAt,durationMinutes)=>{
        await meetingRequest(path+"/reschedule",{method:"POST",body:{startsAt,durationMinutes}});setRescheduling(false);data.refresh();roster.refresh();
      }}/></section>}
      {MEETINGS_INVITATIONS_ENABLED&&m.isHost&&!course&&!appointment&&(scheduled||m.status==="live")&&<MeetingInvitationLinks meetingId={id}/>}
      {m.isHost&&<section className={panelClass+" space-y-4"}>
        <h2 className={titleClass}>Participants</h2>
        {roster.loading&&<Notice>Loading participants…</Notice>}
        <ErrorNotice message={roster.error}/>
        {roster.data?.participants?.length===0&&<p className={muted}>No participants invited yet.</p>}
        {roster.data?.participants?.map(p=><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3e7ef] pb-3" key={p.userId}><div><Link href={"/community/"+p.userId} className="text-sm font-semibold text-[#173472]">{p.displayName}</Link><p className={muted}>{p.role}</p></div><div className="flex items-center gap-2"><Status status={p.participantStatus}/>{!course&&!appointment&&(scheduled||m.status==="live")&&["invited","accepted"].includes(p.participantStatus)&&<button className="text-sm text-red-700 font-semibold" disabled={busy} onClick={()=>{if(window.confirm("Remove this participant?"))void action("/participants/"+p.userId,"DELETE");}}>Remove</button>}</div></div>)}
        {!course&&!appointment&&scheduled&&<InviteForm busy={busy} onInvite={userId=>action("/participants","POST",{userId})}/>}
      </section>}
    </>}
  </div>;
}
export default function MeetingDetail({meetingId}){return <MeetingGate><Detail id={meetingId}/></MeetingGate>;}

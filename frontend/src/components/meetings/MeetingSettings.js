"use client";

import {useState} from "react";
import Link from "next/link";
import {meetingRequest} from "@/lib/meetingsClient";
import {MeetingGate,MeetingHeading,Field,fieldClass,panelClass,muted,titleClass,ErrorNotice,Notice,useMeetingData} from "./MeetingUI";

const days=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const times=Array.from({length:97},(_,i)=>String(Math.floor(i/4)).padStart(2,"0")+":"+String(i%4*15).padStart(2,"0"));

function Preferences({source,onSaved}) {
  const [enabled,setEnabled]=useState(source.appointmentsEnabled);
  const [privacy,setPrivacy]=useState(source.invitationPolicy);
  const [zone,setZone]=useState(source.timeZone);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  async function save(e) {
    e.preventDefault();if(busy)return;setBusy(true);setError("");setMessage("");
    try {await meetingRequest("/preferences",{method:"PUT",body:{appointmentsEnabled:enabled,invitationPolicy:privacy,timeZone:zone}});setMessage("Preferences saved.");onSaved();}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <form className={panelClass+" grid gap-4"} onSubmit={save}>
    <h2 className={titleClass}>Preferences</h2>
    <label className="flex gap-3 items-center text-sm font-semibold"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Allow people to book free appointments with me</label>
    <Field label="Who can invite you?"><select className={fieldClass} value={privacy} onChange={e=>setPrivacy(e.target.value)}><option value="connections">My connections</option><option value="everyone">Everyone on TuLinkUp</option><option value="nobody">Nobody</option></select></Field>
    <Field label="Time zone"><input className={fieldClass} maxLength={100} value={zone} required onChange={e=>setZone(e.target.value)} placeholder="America/Toronto" list="meeting-zones"/></Field>
    <datalist id="meeting-zones">{["UTC","America/Toronto","America/Vancouver","America/New_York","America/Chicago","America/Los_Angeles","Europe/London","Europe/Paris","Africa/Lagos","Africa/Accra","Asia/Kolkata","Asia/Manila","Australia/Sydney"].map(z=><option key={z} value={z}/>)}</datalist>
    <button type="button" className="text-left text-sm font-semibold text-[#26469b]" onClick={()=>setZone(Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC")}>Use my device’s time zone</button>
    <ErrorNotice message={error}/>{message&&<Notice>{message}</Notice>}
    <button className="btn-primary" disabled={busy}>{busy?"Saving…":"Save preferences"}</button>
  </form>;
}
function BookingLink({source,onSaved}) {
  const [slug,setSlug]=useState(source?.slug||"");
  const [title,setTitle]=useState(source?.title||"Meet with me");
  const [description,setDescription]=useState(source?.description||"");
  const [enabled,setEnabled]=useState(source?.isEnabled||false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  async function save(e){
    e.preventDefault();if(busy)return;setBusy(true);setError("");setMessage("");
    try {await meetingRequest("/booking-link",{method:"PUT",body:{slug,title,description,isEnabled:enabled}});onSaved();}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function copy() {
    try{await navigator.clipboard.writeText(window.location.origin+"/meetings/book/"+source.slug);setMessage("Booking link copied.");}
    catch{setMessage("Copy the booking link from your browser’s address bar after opening it.");}
  }
  return <form className={panelClass+" grid gap-4"} onSubmit={save}>
    <h2 className={titleClass}>Personal booking link</h2>
    <Field label="Link name"><div className="flex items-center flex-wrap gap-1"><span className={muted}>/meetings/book/</span><input className={fieldClass+" flex-1 min-w-32"} required minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} onChange={e=>setSlug(e.target.value)} placeholder="your-name"/></div></Field>
    <Field label="Appointment title"><input className={fieldClass} required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
    <Field label="Description"><textarea className={fieldClass} rows={3} maxLength={2000} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
    <label className="flex gap-3 items-center text-sm font-semibold"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Publish booking link</label>
    <ErrorNotice message={error}/><button className="btn-primary" disabled={busy}>{busy?"Saving…":"Save booking link"}</button>
    {source&&<div className="rounded-xl bg-[#f7f9fd] p-3 space-y-3"><p className="text-sm font-semibold text-[#173472]">{source.isBookable?"Your link is enabled":"Your link is not bookable yet"}</p><p className={muted+" break-all"}>/meetings/book/{source.slug}</p><div className="flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={copy}>Copy link</button>{source.isBookable&&<Link href={"/meetings/book/"+source.slug} className="btn-secondary">Preview</Link>}</div>{message&&<Notice>{message}</Notice>}</div>}
  </form>;
}
function AvailabilityForm({period,onDone,onCancel}) {
  const [day,setDay]=useState(period?.dayOfWeek||1);
  const [start,setStart]=useState(period?.startTime?.slice(0,5)||"09:00");
  const [end,setEnd]=useState(period?.endTime?.slice(0,5)||"17:00");
  const [enabled,setEnabled]=useState(period?.isEnabled??true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function save(e) {
    e.preventDefault();if(busy)return;setBusy(true);setError("");
    try {await meetingRequest("/availability"+(period?"/"+period.availabilityId:""),{method:period?"PUT":"POST",body:{dayOfWeek:day,startTime:start,endTime:end,isEnabled:enabled}});onDone();}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <form onSubmit={save} className="grid gap-3 rounded-xl border border-[#e3e7ef] p-3">
    <Field label="Day"><select className={fieldClass} value={day} onChange={e=>setDay(Number(e.target.value))}>{days.map((d,i)=><option value={i+1} key={d}>{d}</option>)}</select></Field>
    <div className="grid grid-cols-2 gap-2"><Field label="Start"><select className={fieldClass} value={start} onChange={e=>setStart(e.target.value)}>{times.slice(0,-1).map(t=><option key={t}>{t}</option>)}</select></Field><Field label="End"><select className={fieldClass} value={end} onChange={e=>setEnd(e.target.value)}>{times.slice(1).map(t=><option key={t}>{t}</option>)}</select></Field></div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Available for bookings</label>
    <ErrorNotice message={error}/><div className="flex gap-2"><button className="btn-primary" disabled={busy||start>=end}>{busy?"Saving…":"Save period"}</button><button className="btn-secondary" disabled={busy} type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}
function Availability({source,onSaved}) {
  const [editing,setEditing]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function remove(id){
    if(busy||!window.confirm("Delete this availability period? Existing appointments will remain scheduled."))return;
    setBusy(true);setError("");
    try{await meetingRequest("/availability/"+id,{method:"DELETE"});onSaved();}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section className={panelClass+" space-y-4"}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className={titleClass}>Weekly availability</h2><button className="btn-secondary" disabled={!!editing||busy} onClick={()=>setEditing("new")}>Add time</button></div>
    <p className={muted}>All periods use {source.timeZone}. Existing appointments remain scheduled when availability changes.</p>
    {source.availability.length===0&&<p className={muted}>Add the times when you are available for appointments.</p>}
    {source.availability.map(p=><div key={p.availabilityId} className="rounded-xl border border-[#e3e7ef] p-3 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-semibold text-[#173472]">{days[p.dayOfWeek-1]} · {p.startTime.slice(0,5)}–{p.endTime.slice(0,5)}</p><p className={muted}>{p.isEnabled?"Enabled":"Disabled"}</p></div><div className="flex gap-3"><button disabled={busy||!!editing} className="text-sm font-semibold text-[#26469b]" onClick={()=>setEditing(p)}>Edit</button><button disabled={busy||!!editing} className="text-sm font-semibold text-red-700" onClick={()=>remove(p.availabilityId)}>Delete</button></div></div>
      {editing?.availabilityId===p.availabilityId&&<AvailabilityForm period={p} onDone={()=>{setEditing(null);onSaved();}} onCancel={()=>setEditing(null)}/>}
    </div>)}
    {editing==="new"&&<AvailabilityForm onDone={()=>{setEditing(null);onSaved();}} onCancel={()=>setEditing(null)}/>}
    <ErrorNotice message={error}/>
  </section>;
}
function Settings(){
  const pref=useMeetingData("/preferences"), link=useMeetingData("/booking-link"), avail=useMeetingData("/availability");
  return <div className="space-y-4"><MeetingHeading title="Booking settings" description="Set your privacy, personal link and weekly availability."/>
    {(pref.loading||link.loading||avail.loading)&&<Notice>Loading settings…</Notice>}
    <ErrorNotice message={pref.error||link.error||avail.error}/>
    {pref.data&&<Preferences source={pref.data.preferences} onSaved={()=>{link.refresh();avail.refresh();}}/>}
    {link.data&&<BookingLink source={link.data.bookingLink} onSaved={link.refresh}/>}
    {avail.data&&<Availability source={avail.data} onSaved={avail.refresh}/>}
  </div>;
}
export default function MeetingSettings(){return <MeetingGate><Settings/></MeetingGate>;}

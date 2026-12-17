"use client";
import {useEffect,useState,useRef} from "react";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";
import {sponsoredCampusAccess} from "@/lib/sponsoredCampusAccess.mjs";
import {sessionTime} from "@/lib/courseSessionTime.mjs";

const panel="panel space-y-4 p-5 break-words";
const input="mt-1 block w-full rounded-xl border border-slate-300 p-3 font-normal";
const row="flex flex-wrap items-center gap-3";
const local=time=>new Date(time).toLocaleString();
function Field({label,area,...props}){
 const Tag=area?"textarea":"input";
 return <label className="block font-semibold">{label}<Tag className={input} required {...props}/></label>;
}
function Pdf({required}){
 return <Field name="file" label={"Transcript or supporting document · PDF up to 512 KiB"+(required?"":" (optional)")} type="file" accept="application/pdf,.pdf" required={required}/>;
}
export async function readPdf(file){
 if(!file?.name)return null;
 if(!file.size||file.size>524288)throw new Error("pdf");
 const bytes=new Uint8Array(await file.arrayBuffer());
 let binary="";
 for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 if(!binary.startsWith("%PDF-")||!binary.slice(-1024).includes("%%EOF"))throw new Error("pdf");
 return btoa(binary);
}
export function download(value,filename="application-document.pdf"){
 const link=document.createElement("a");
 const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(value),c=>c.charCodeAt(0))],{type:"application/pdf"}));
 link.href=url;link.download=filename;link.click();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function loadMemberships(){
 const response=await fetch("/api/profile/campus/memberships",{
  credentials:"same-origin",cache:"no-store",signal:AbortSignal.timeout(15000)
 });
 if(!response.ok)throw new Error("Membership unavailable");
 const data=await response.json();
 if(data.success!==true)throw new Error("Membership unavailable");
 return data.memberships;
}
export function PeerCampuses(){
 const [access,setAccess]=useState(null),[id,select]=useState("");
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  partnershipRequest("campus",{op:"partners"})
   .then(data=>sponsoredCampusAccess(data.items,loadMemberships))
   .then(result=>{if(active)setAccess(result);})
   .catch(()=>{if(active)setAccess({kind:"error"});});
  return ()=>{active=false;};
 },[retry]);
 if(!access)return <p role="status">Checking campus membership…</p>;
 if(access.kind==="error")return <section className={panel}>
  <p role="alert">We couldn’t check your campus status.</p>
  <button type="button" className="btn-secondary" onClick={()=>{setAccess(null);setRetry(value=>value+1);}}>Try again</button>
 </section>;
 if(access.kind==="join")return <section className={panel}>
  <h2 className="font-bold">Join your campus to apply</h2>
  <p>Verify your school email as a current student. Sponsored tutoring is available at participating schools.</p>
  <Link href="/campus/join" className="btn-primary">Join your campus</Link>
 </section>;
 if(access.kind==="inactive")return <section className={panel}>
  <h2 className="font-bold">Your campus is currently unavailable</h2>
  <Link href="/dashboard/student/campuses" className="btn-secondary">My campuses</Link>
 </section>;
 if(access.kind==="waiting")return <section className={panel}>
  <h2 className="text-xl font-bold text-[#173472]">Sponsored tutoring isn’t available yet</h2>
  {access.campuses.map(m=><div key={m.institutionId} className="rounded-xl bg-slate-50 p-4">
   <h3 className="font-bold">{m.institutionName}</h3>
   <p className="text-sm font-semibold text-emerald-800">Verified institutional email</p>
  </div>)}
  <p>Your campus membership is verified. You can apply here once your school has an active TuLinkUp partnership and opens applications.</p>
  {process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED==="true"&&<p>You can apply to volunteer as a peer tutor without a school partnership.</p>}
  <div className={row}>
   {process.env.NEXT_PUBLIC_CAMPUS_VOLUNTEER_ENABLED==="true"&&<Link href="/dashboard/student/volunteering" className="btn-primary">Explore volunteer tutoring</Link>}
   <Link href="/dashboard/student/campuses" className="btn-secondary">My campuses</Link>
  </div>
 </section>;
 const {schools}=access;
 const campus=id||schools[0].id;
 return <div className="space-y-4"><label className="block font-bold">Your campus<select className={input} value={campus} onChange={e=>select(e.target.value)}>
 {schools.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <PeerApplications key={campus} campus={campus}/></div>;
}
function Review({item,run,funded}){
 const [details,setDetails]=useState(null),[decision,setDecision]=useState(item.state==="approved"?"revoked":"");
 const approved=item.state==="approved";
 return <>
 {!approved&&<>
 <button type="button" className="btn-secondary" onClick={()=>details?setDetails(null):run("peerRead",{},setDetails)}>{details?"Hide private details":"View student ID and document"}</button>
 {details&&<div className="rounded-xl bg-slate-50 p-4">Student ID · {details.studentId}
 {details.file&&<button type="button" className="btn-secondary" onClick={()=>download(details.file)}>Download private PDF</button>}</div>}
 {item.state!=="documents"&&<details><summary className="cursor-pointer font-bold">Arrange an interview</summary>
 <p>Schedule a one-on-one meeting in TuLinkUp Meetings. Paste its private share link here. Only use a link created for this applicant.</p>
 <form onSubmit={e=>{e.preventDefault();run("peerInterview",{url:e.currentTarget.elements.url.value.trim()});}}>
 <Field name="url" label="Meeting invitation link" type="url"/><button className="btn-secondary">Attach interview</button></form></details>}
 </>}
 <form className="space-y-3" onSubmit={e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  if(window.confirm("Save this decision and share the note with the student?"))run("peerDecision",{decision,note:f.get("note"),hours:decision==="approved"?Number(f.get("hours")):null,compensation:f.get("compensation")||""});
 }}>
 {!approved&&<label className="block font-bold">Decision<select required className={input} value={decision} onChange={e=>setDecision(e.target.value)}>
 <option value="">Choose a decision</option>
 {item.state!=="documents"&&<><option value="review">Under review</option><option value="shortlisted">Shortlist</option><option value="waitlisted">Waitlist</option>
 <option disabled={!funded} value="approved">Approve for this course</option></>}
 <option value="documents">Request a document</option><option value="declined">Decline</option></select></label>}
 {decision==="approved"&&<><Field label="Compensation terms including currency" name="compensation" minLength={2} maxLength={200}/>
 <Field label="Maximum tutoring hours per week for this course" name="hours" type="number" min={1} max={40}/></>}
 <Field area label="Note to student" name="note" maxLength={500} required={decision==="documents"} minLength={decision==="documents"?3:undefined}/>
 <button className="btn-primary">{approved?"Revoke approval":"Save decision"}</button>
 </form></>;
}
function StudentActions({item,run}){
 return <>
 {item.invitation&&<a className="btn-primary" href={item.invitation}>Open interview invitation</a>}
 {item.state==="documents"&&<form onSubmit={e=>{e.preventDefault();run("peerFile",{file:e.currentTarget.elements.file.files[0]});}}>
 <Pdf required/><button className="btn-secondary">Submit replacement document</button></form>}
 {item.state==="approved"&&<>
 <p>{item.listed?"Listed on campus":"Private"} · Listing shows your name, course and open times to campus members.</p>
 <button className="btn-primary" onClick={()=>run("peerPublish",{visible:!item.listed})}>{item.listed?"Hide listing":"List me as a campus tutor"}</button>
 <form className="space-y-3" onSubmit={e=>{e.preventDefault();run("peerSlot",{time:sessionTime(e.currentTarget.elements.start.value)});}}>
 <Field type="datetime-local" step={900} label="Local start time · 30-minute session" name="start"/>
 <p>Choose a quarter hour at least 15 minutes ahead within 90 days. Weekly limits reset Monday at midnight UTC.</p>
 <button className="btn-secondary">Add time</button></form>
 {item.slots?.map(s=><div key={s.id} className={row}>{local(s.time)} {s.meeting?<Link href={"/meetings/"+s.meeting}>{s.status} · View meeting</Link>:<button className="btn-secondary" onClick={()=>run("peerRemoveSlot",{slot:s.id})}>Remove time</button>}</div>)}
 <p>Manage existing bookings in Meetings. Hiding or withdrawing your listing leaves booked meetings in place.</p></>}
 <button className="btn-secondary" onClick={()=>window.confirm("Withdraw this course application and remove any listing?")&&run("peerWithdraw",{})}>Withdraw application</button></>;
}
function Apply({page,run}){
 return <section className={panel}>
 <h2 className="text-xl font-bold">Apply to be a peer tutor</h2>
 <p>{page.name} · Current student</p>
 {page.paused?<p>Your school has paused new applications. Existing applications are shown below.</p>:
 <form className="space-y-4" onSubmit={e=>{
  e.preventDefault();const form=e.currentTarget,f=Object.fromEntries(new FormData(form));
  run("peerApply",{...f,year:Number(f.year),grade:Number(f.grade),consent:f.consent==="on",id:crypto.randomUUID(),revision:page.revision},()=>form.reset());
 }}>
 <p>Submit one application per course. Your school reviews each independently.</p>
 <Field label="Academic program" name="program" minLength={2} maxLength={200} defaultValue={page.program||""} readOnly={!!page.program}/>
 <div className="grid gap-4 sm:grid-cols-2">
 <Field label="Student ID" name="studentId" autoComplete="off" maxLength={64}/>
 <Field label="Year of study" name="year" type="number" min={1} max={12}/>
 <Field label="Course code" name="code" maxLength={30} placeholder="CSE 310" pattern="[A-Za-z0-9][A-Za-z0-9 ._\-]*"/>
 <Field label="Course name" name="course" minLength={2} maxLength={100}/>
 </div>
 <Field label={"Your course grade (%) · minimum "+page.minimum+"%"} name="grade" type="number" step="0.01" min={page.minimum} max={100}/>
 <Field area required={false} label="Tutoring experience (optional)" name="experience" maxLength={1000}/>
 <Field area label="Why would you like to tutor this course?" name="motivation" minLength={10} maxLength={1200}/>
 <Field area label="Weekly availability and time zone" name="availability" minLength={3} maxLength={500}/>
 <Pdf required={page.transcript}/>
 <label className="block"><input name="consent" type="checkbox" required/> I confirm these details are accurate and consent to sharing my application and any uploaded document with my school for review.</label>
 <button className="btn-primary">Submit course application</button>
 </form>}</section>;
}
export default function PeerApplications({staff=false,campus}){
 const [page,setPage]=useState(null),[message,say]=useState(""),[busy,setBusy]=useState(false);
 const [query,setQuery]=useState({offset:0,search:""}),lock=useRef(false);
 useEffect(()=>{
  let active=true;
  partnershipRequest(staff?"portal":"campus",{op:"peerList",...(staff?{}:{campus}),offset:0,search:""}).then(data=>{
   if(active)setPage(data);
  }).catch(()=>{if(active)say("Could not load course applications. Check your campus access and refresh.");});
  return ()=>{active=false;};
 },[staff,campus]);
 async function run(op,data={},after,next=query){
  if(lock.current)return;
  lock.current=true;setBusy(true);say("");
  const call=(action,params)=>partnershipRequest(staff?"portal":"campus",{op:action,...(staff?{}:{campus}),...params});
  let saved=false;
  try{
   if(op!=="peerList"){
    if("file" in data)data.file=await readPdf(data.file);
    const result=await call(op,data);
    after?.(result);
    if(op==="peerRead")return;
    saved=true;
    if(op==="peerApply")next={offset:0,search:""};
   }
   const fresh=await call("peerList",next);
   setPage(fresh);setQuery(next);
   say(op==="peerApply"?"Application submitted. You can now apply for another course.":saved?"Changes saved.":"Applications refreshed.");
  }catch(error){
   say(saved?"Saved. Refresh to see your changes.":error.message==="pdf"?"Choose a PDF up to 512 KiB.":({
    400:"Check the form, file format or meeting details.",401:"Please sign in again.",403:"Check your campus permissions.",404:"This application or campus is unavailable.",409:"Check for duplicate courses, conflicting times or changed requirements. Refresh before retrying.",413:"Choose a smaller PDF."
   })[error.status]||"Could not confirm the result. Refresh before retrying.");
  }finally{lock.current=false;setBusy(false);}
 }
 function browse(offset,search=query.search){run("peerList",{},null,{offset,search});}
 return <fieldset className="min-w-0 space-y-4" disabled={busy}>
 <div className={row}><h2 className="text-xl font-bold">Course applications</h2><button className="btn-secondary" onClick={()=>browse(query.offset)}>Refresh applications</button></div>
 <p aria-live="polite">{busy?"Working…":message}</p>
 {page&&<>
 {staff?<section className={panel}>
 <form className="space-y-3" key={page.revision} onSubmit={e=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  run("peerPolicy",{revision:page.revision,minimum:Number(f.get("minimum")),paused:f.has("paused"),transcript:f.has("transcript")});
 }}>
 <h3 className="font-bold">New application requirements</h3>
 <Field label="Minimum course grade (%)" name="minimum" type="number" min={0} max={100} defaultValue={page.minimum}/>
 <label className="block"><input name="transcript" type="checkbox" defaultChecked={page.transcript}/> Require a transcript</label>
 <label className="block"><input name="paused" type="checkbox" defaultChecked={page.paused}/> Pause new course applications</label>
 <button className="btn-primary">Save requirements</button></form>
 {!page.funded&&<p>TuLinkUp must authorize sponsorship before you can approve a tutor.</p>}
 <form onSubmit={e=>{e.preventDefault();browse(0,e.currentTarget.elements.term.value.trim());}}>
 <Field label="Search by course or code" name="term" required={false} maxLength={100}/><button className="btn-secondary">Search</button></form>
 </section>:<Apply page={page} run={run}/>}
 <h3 className="font-bold">{staff?"Student applications":"My course applications"}</h3>
 {!page.items.length&&<p>No applications on this page.</p>}
 {page.items.map(item=>{
  const actions={item,run:(op,data,after)=>run(op,{id:item.id,revision:item.revision,...data},after)};
  return <article className={panel} key={item.id+":"+item.revision}>
  <div className={row}><h3 className="font-bold text-[#173472]">{item.code} · {item.course}</h3><span className="rounded-full bg-blue-50 px-3 py-1 capitalize">{{review:"Under review",documents:"Document requested"}[item.state]||item.state}</span></div>
  <p>{item.full_name} · {item.program||"Current student"} · Year {item.year_no}</p>
  <details><summary className="cursor-pointer font-semibold">Application details</summary>
  <p>Grade {item.grade}% · Required {item.minimum}%</p><p>Experience · {item.experience||"None provided"}</p><p>Motivation · {item.motivation}</p><p>Availability · {item.availability}</p>
  {item.attached&&<p>Document attached</p>}</details>
  {item.note&&<p>School note · {item.note}</p>}
  {item.compensation&&<p>{item.compensation} · Up to {item.weekly_hours} hours a week</p>}
  {item.interview_at&&<p>Interview · {local(item.interview_at)}</p>}
  {!["withdrawn","declined","revoked"].includes(item.state)&&(staff?<Review {...actions} funded={page.funded}/>:<StudentActions {...actions}/>)}
  </article>;
 })}
 <div className={row}>{query.offset>0&&<button className="btn-secondary" onClick={()=>browse(query.offset-10)}>Previous</button>}
 {page.more&&<button className="btn-secondary" onClick={()=>browse(query.offset+10)}>Next</button>}</div>
 </>}
 </fieldset>;
}

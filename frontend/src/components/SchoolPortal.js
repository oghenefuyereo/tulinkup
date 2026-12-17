"use client";
import PeerApplications from "./campus/PeerApplications";
import {Recruiter} from "./Recruitment";
import {useEffect,useState} from "react";
import Image from "next/image";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";
import {sessionTime} from "@/lib/courseSessionTime.mjs";
const field="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 text-base font-normal text-slate-900";
const panel="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";
const date=s=>new Date(s).toLocaleString();
const call=(op,data={})=>partnershipRequest("portal",{op,...data});
const lists=["students","tutors","updates","sessions","resources","questions","sponsored"];
function failure(e){
 return ({400:"Check the fields, including the school domain and local time.",403:"Your access has expired or changed. Sign in again.",404:"That record is no longer available.",409:"The record changed or the action is unavailable. Refresh before continuing.",429:"Please wait before sending another invitation."})[e.status]||"Could not confirm the result. Refresh before trying again.";
}
export default function SchoolPortal(){
 const [mode,setMode]=useState("loading"),[school,setSchool]=useState(null),[tab,setTab]=useState("overview"),[list,setList]=useState({items:[]}),[offset,setOffset]=useState(0);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 useEffect(()=>{
  let live=true;
  const token=new URLSearchParams(window.location.hash.slice(1)).get("login");
  if(token){
   const timer=setTimeout(()=>setMode("confirm"),0);return ()=>clearTimeout(timer);
  }
  call("overview").then(result=>{if(live){setSchool(result);setMode("ready");}}).catch(e=>{if(live){setMode("signin");if(![401,403].includes(e.status))setError(failure(e));}});
  return ()=>{live=false;};
 },[]);
 useEffect(()=>{
  if(mode!=="ready")return;
  const timer=setInterval(()=>{if(!document.hidden&&!busy)call("overview").catch(e=>{if([401,403].includes(e.status)){setSchool(null);setMode("signin");}});},60000);
  return ()=>clearInterval(timer);
 },[mode,busy]);
 async function run(op,body={},next=tab,start=offset){
  if(busy)return;
  if(["remove","revoke","review","pause","unlist","hide","answer","decideSponsored","openSponsored","pauseSponsored","confirmTutor","removeTutor"].includes(op)&&!window.confirm("Confirm this change for your institution?"))return;
  setBusy(true);setError("");setNotice("");
  try{
   if(op==="request"){
    await call(op,body);setNotice("If this address has active access, check your email for a private sign-in link. It expires in 10 minutes.");return;
   }
   if(op==="exchange"){
    await call(op,{token:new URLSearchParams(window.location.hash.slice(1)).get("login")});
    window.history.replaceState(null,"",window.location.pathname);next="overview";start=0;
   }else if(op==="logout"){
    await call(op);setSchool(null);setList({items:[]});setMode("signin");return;
   }else if(op!=="load"){
    const r=await call(op,body);
    if(r.sent===false)setError("Delivery could not be confirmed. Wait one minute before resending.");
    else setNotice(op==="invite"?"Invitation sent.":"Changes saved.");
   }
   const result=await call("overview");
   if(!result.campus&&lists.includes(next))next="overview";
   const page=lists.includes(next)?await call(next,{offset:start}):{items:[]};
   setSchool(result);setList(page);setTab(next);setOffset(start);setMode("ready");
  }catch(e){
   if([401,403].includes(e.status)||op==="exchange"){
    setSchool(null);setList({items:[]});setMode("signin");window.history.replaceState(null,"",window.location.pathname);
   }
   setError(op==="exchange"?"Sign-in could not be confirmed. Refresh or request a new link.":failure(e));
  }finally{setBusy(false);}
 }
 function submit(op){
  return e=>{
   e.preventDefault();const form=e.currentTarget,body=Object.fromEntries(new FormData(form));
   if(op==="publish"){
    if(body.starts&&!sessionTime(body.starts)){setError("Choose a future time within one year.");return;}
    body.starts=body.starts?sessionTime(body.starts):null;
   }
   if(op==="profile")body.version=school.version;
   void run(op,body);
  };
 }
 const feedback=<>{notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-emerald-900">{notice}</p>}{error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}</>;
 if(mode==="loading")return <p className="p-8" role="status">Checking institution access…</p>;
 if(!school||mode!=="ready")return <section className="mx-auto my-12 max-w-lg px-4 text-[#173472]">
  <div className="rounded-t-2xl border-b-4 border-yellow-400 bg-[#173472] p-7 text-white"><p className="font-bold text-yellow-300">TuLinkUp for institutions</p>
   <h1 className="mt-2 text-3xl font-extrabold">Administrator sign-in</h1></div>
  <fieldset disabled={busy} className="space-y-5 rounded-b-2xl bg-white p-6 shadow-sm">
   {feedback}
   {mode==="confirm"?<><p>Continue only if you requested this private link. Signing in opens your school workspace on this device.</p>
    <button className="btn-primary" onClick={()=>run("exchange")}>Open dashboard</button></>:
   <form className="space-y-4" onSubmit={submit("request")}>
    <p>Use your accepted administrator email and the domain verified during onboarding.</p>
    <label className="block font-bold">School domain<input name="domain" required placeholder="example.edu" className={field}/></label>
    <label className="block font-bold">Work email<input name="email" type="email" autoComplete="email" required className={field}/></label>
    <button className="btn-primary">{busy?"Sending…":"Email me a sign-in link"}</button>
   </form>}
   <Link href="/institutions/partner" className="block font-bold underline">Request a partnership</Link>
  </fieldset>
 </section>;
 const tabs={overview:"Overview",...(school.campus?{students:"Students",tutors:"Peer tutors",updates:"Announcements & events",sessions:"Tutoring",resources:"Resources",questions:"Student questions",...(school.primary?{jobs:"Jobs & recruitment",hiring:"Course applications",sponsored:"Earlier intakes"}:{})}:{}),...(school.primary?{staff:"Administrators",profile:"Profile"}:{})};
 return <section className="mx-auto max-w-6xl space-y-5 px-4 py-8 text-[#173472]">
  <header className="flex flex-wrap items-center gap-4 rounded-2xl border-b-4 bg-[#173472] p-6 text-white" style={{borderBottomColor:school.color}}>
   {school.logo&&<Image src={school.logo} width={80} height={80} unoptimized alt="" className="rounded-xl bg-white p-2"/>}
   <div className="min-w-0 flex-1 break-words"><p className="text-sm font-semibold text-yellow-300">Institution dashboard · {school.primary?"Primary administrator":"Administrator"}</p>
    <h1 className="text-3xl font-bold">{school.name}</h1><p>{school.email}</p></div>
   <button disabled={busy} className="rounded-lg border px-4 py-2" onClick={()=>run("logout")}>Sign out</button>
  </header>
  <fieldset className="min-w-0 space-y-5" disabled={busy}>
   <nav className="flex flex-wrap gap-2">{Object.entries(tabs).map(([key,label])=><button key={key} className={key===tab?"btn-primary":"btn-secondary"} aria-pressed={tab===key} onClick={()=>run("load",{},key,0)}>{label}</button>)}
    <button className="btn-secondary" onClick={()=>run("load")}>{busy?"Please wait…":"Refresh"}</button></nav>
   {feedback}
   {tab==="overview"&&<>
    <article className={panel}><h2 className="text-xl font-bold">{school.campus||school.domain}</h2><p className="whitespace-pre-wrap break-words">{school.summary}</p>
     {!school.campus&&<p className="rounded-xl bg-amber-50 p-4">Campus access is pending. Ask your TuLinkUp contact to connect your verified domain to the campus directory.</p>}</article>
    {school.campus&&<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
     {[[school.students,"Active students"],[school.pending,"Pending tutor applications"],[school.upcoming,"Upcoming sessions"],[school.completed,"Completed sessions · 30 days"],[school.hours,"Tutoring hours · 30 days"]].map(([count,label])=><article className={panel} key={label}><strong className="text-3xl">{count}</strong><p>{label}</p></article>)}
    </div>}
   </>}
   {tab==="profile"&&<form className={panel} key={school.version} onSubmit={submit("profile")}>
    <h2 className="text-xl font-bold">Institution profile</h2><p>Contact TuLinkUp to change verified identity or branding assets.</p>
    <label className="block">About your school<textarea required minLength={10} maxLength={1200} name="summary" rows={5} defaultValue={school.summary} className={field}/></label>
    <label className="block">Brand colour <input name="color" type="color" defaultValue={school.color}/></label><button className="btn-primary">Save profile</button>
   </form>}
   {tab==="staff"&&<>
    <form className={panel} key={school.version} onSubmit={submit("invite")}><label className="block font-bold">New administrator at {school.domain}<input type="email" name="email" required className={field}/></label>
     <button className="btn-primary">Send invitation</button></form>
    {school.staff.map(member=><article key={member.id} className={panel}><strong className="break-all">{member.email}</strong>
     <p>{member.primary?"Primary administrator":member.accepted?"Active":"Invitation expires "+date(member.expires)}</p>
     {!member.primary&&<div className="flex gap-2">{!member.accepted&&<button className="btn-secondary" onClick={()=>run("invite",{email:member.email})}>Resend invitation</button>}
     <button className="btn-secondary" onClick={()=>run("revoke",{id:member.id})}>Revoke access</button></div>}</article>)}
   </>}
   {tab==="jobs"&&school.primary&&school.campus&&<Recruiter mode="school"/>}
   {tab==="hiring"&&school.primary&&school.campus&&<PeerApplications staff/>}
   {tab==="sponsored"&&<section className={panel}>
    <h2 className="text-xl font-bold">Sponsored peer tutoring</h2>
    {!list.enabled?<p>Ask your TuLinkUp administrator to enable sponsored tutoring for this campus.</p>:<>
     <p>Your institution manages hiring and payment directly. After hiring a shortlisted student, confirm their role and provide a public tutoring page on your school domain. The tutor chooses whether to appear in the directory.</p>
     {list.accepting?<><p className="whitespace-pre-wrap break-words">{list.terms}</p>
      <button className="btn-secondary" onClick={()=>run("pauseSponsored",{intake:list.intake})}>Pause applications</button></>:
      <form key={list.intake} className="space-y-3" onSubmit={submit("openSponsored")}>
       <input type="hidden" name="intake" value={list.intake}/>
       <label className="block">Subjects, eligibility, compensation and follow-up instructions
        <textarea required className={field} name="terms" minLength={10} maxLength={1200} readOnly={!!list.terms} defaultValue={list.terms||""}/>
       </label>
       <p>Terms stay fixed for this intake. You can pause and reopen applications.</p>
       <button className="btn-primary">{list.terms?"Reopen applications":"Open applications"}</button>
      </form>}
    </>}
   </section>}
   {tab==="resources"&&<form key={list.items[0]?.id||"empty"} className={panel} onSubmit={submit("resource")}>
    <h2 className="text-xl font-bold">Share a school resource</h2>
    <p>Current students can open up to 30 school links. Use trusted sites without private access codes.</p>
    <label className="block">Resource name<input className={field} name="title" required minLength={2} maxLength={120}/></label>
    <label className="block">HTTPS address<input className={field} name="url" type="url" placeholder="https://school.edu/library" required maxLength={1000}/></label>
    <button className="btn-primary">Add resource</button>
   </form>}
   {tab==="questions"&&<p>Replies are final. Keep personal details private. Only share answers when the question and reply are safe for all campus students.</p>}
   {tab==="updates"&&<form className={panel} onSubmit={submit("publish")} key={list.items[0]?.id||"new"}>
    <h2 className="text-xl font-bold">Post to Campus</h2>
    <label className="block">Title<input name="title" required minLength={2} maxLength={120} className={field}/></label>
    <label className="block">Message or event details<textarea name="body" required minLength={2} maxLength={1500} className={field}/></label>
    <label className="block">Event start in local time (leave blank for announcements)<input name="starts" type="datetime-local" className={field}/></label>
    <button className="btn-primary">Publish to students</button>
   </form>}
   {tab==="tutors"&&<p>Record the school decision. TuLinkUp performs the final volunteer review.</p>}
   {tab==="students"&&<p>Manage delivery of school posts. This does not change membership or personal account access.</p>}
   {lists.includes(tab)&&!list.items.length&&<p>No entries on this page.</p>}
   {list.items.map(row=><article key={row.id} className={panel}>
    <h2 className="break-words text-lg font-bold">{row.full_name||row.title||row.topic_name||row.question}</h2>
    {tab==="sponsored"&&<>
     <p className="break-words">{row.subject} · {date(row.submitted_at)} · {row.status}</p>
     <p className="whitespace-pre-wrap break-words">{row.experience}</p>
     {row.status==="shortlisted"&&(row.listing?<div className="space-y-2 rounded-xl bg-blue-50 p-4">
      <p>{row.listing.visible?"Listed on Campus":"Confirmed · private"} · {row.listing.subject}</p>
      <p className="break-all">{row.listing.url}</p>
      <button className="btn-secondary" onClick={()=>run("removeTutor",{intake:list.intake,id:row.id,listing:row.listing.id})}>Remove tutor confirmation</button>
     </div>:<form className="space-y-3" onSubmit={submit("confirmTutor")}>
      <input type="hidden" name="intake" value={list.intake}/>
      <input type="hidden" name="id" value={row.id}/>
      <label className="block">Public subject or course code<input className={field} required name="subject" minLength={2} maxLength={100} defaultValue={row.subject}/></label>
      <label className="block">Public school tutoring page<input className={field} required name="url" type="url" maxLength={1000} placeholder={"https://"+school.domain+"/tutoring"}/></label>
      <p>Use the school domain or a subdomain, without query parameters, access codes or fragments.</p>
      <label className="block"><input required type="checkbox"/> Our institution has appointed this student as a sponsored peer tutor.</label>
      <button className="btn-primary">Confirm sponsored tutor</button>
     </form>)}
     {row.status==="pending"&&<div className="flex flex-wrap gap-2">{["shortlisted","declined"].map(decision=><button key={decision} className="btn-secondary" onClick={()=>run("decideSponsored",{intake:list.intake,id:row.id,decision})}>{decision==="shortlisted"?"Shortlist":"Decline"}</button>)}</div>}
    </>}
    {tab==="resources"&&<>
     <a className="block break-all text-blue-800 underline" href={row.url} rel="noopener noreferrer nofollow" target="_blank">{row.url}</a>
     <button className="btn-secondary" onClick={()=>run("unlist",{id:row.id})}>Remove resource</button>
    </>}
    {tab==="questions"&&<>
     <p>{date(row.created_at)} · {row.shared?"Shared with campus":"Private"}</p>
     {row.answer?<p className="whitespace-pre-wrap break-words">{row.answer}</p>:<form className="space-y-3" onSubmit={e=>{
       e.preventDefault();const data=new FormData(e.currentTarget);
       void run("answer",{id:row.id,answer:data.get("answer"),shared:data.has("shared")});
     }}>
      <label className="block">Your reply<textarea className={field} name="answer" required minLength={2} maxLength={1200}/></label>
      {row.consent&&<label className="block"><input type="checkbox" name="shared"/> Share the question and answer with campus students</label>}
      <button className="btn-primary">Send reply</button>
     </form>}
     {row.shared&&<button className="btn-secondary" onClick={()=>run("hide",{id:row.id})}>Make private</button>}
    </>}
    {tab==="students"&&<><p>Verified {date(row.verified_at)}</p><button className="btn-secondary" onClick={()=>run("pause",{student:row.id,paused:!row.paused})}>{row.paused?"Resume school posts":"Pause school posts"}</button></>}
    {tab==="sessions"&&<p>{date(row.starts_at)} · {row.duration_minutes} minutes · {row.status}</p>}
    {tab==="tutors"&&<><p className="break-words">{row.topic_name} · {row.experience_summary}</p>
     {row.decision?<strong>School decision · {row.decision}</strong>:<div className="flex gap-2">{["approved","declined"].map(decision=><button key={decision} className="btn-secondary" onClick={()=>run("review",{id:row.id,decision})}>{decision==="approved"?"Approve for review":"Decline"}</button>)}</div>}</>}
    {tab==="updates"&&<><p>{row.starts_at?"Event · "+date(row.starts_at):"Posted "+date(row.posted_at)}</p><p className="whitespace-pre-wrap break-words">{row.body}</p>
     <button className="btn-secondary" onClick={()=>run("remove",{id:row.id})}>Remove post</button></>}
   </article>)}
   <div className="flex gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>run("load",{},tab,offset-20)}>Previous</button>}{list.more&&<button className="btn-secondary" onClick={()=>run("load",{},tab,offset+20)}>Next</button>}</div>
  </fieldset>
 </section>;
}

"use client";
import Link from "next/link";
import {useEffect,useState,useRef} from "react";
import {useAuth} from "@/context/AuthContext";
import {partnershipRequest} from "@/lib/partnershipRequest";
import {sessionTime} from "@/lib/courseSessionTime.mjs";
import {readPdf,download} from "./campus/PeerApplications";

const card="panel min-w-0 space-y-4 break-words p-5",stack="min-w-0 space-y-4",row="flex flex-wrap items-center gap-3";
const field="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 font-normal text-slate-900";
const heading="text-xl font-bold text-[#173472]";
const when=v=>new Date(v).toLocaleString();
const fields=e=>Object.fromEntries(new FormData(e.currentTarget));
const terminal=s=>["hired","withdrawn","declined"].includes(s);
function Field({name,label,choices,area,value,optional,...props}){
 const Tag=choices?"select":area?"textarea":"input";
 return <label className="block font-semibold">{label}
 <Tag name={name} required={!optional} className={field} defaultValue={value??undefined} {...props}>
 {choices?.map(c=><option key={c} value={c}>{c}</option>)}</Tag></label>;
}
function Action({children,...props}){return <button type="button" className="btn-secondary" {...props}>{children}</button>;}
function Banner({title,children}){return <header className="space-y-3 rounded-2xl border-b-4 border-[#f5c518] bg-[#173472] p-6 text-white">
 <p className="text-sm font-bold text-yellow-300">TuLinkUp Careers</p><h1 className="text-3xl font-bold">{title}</h1>{children}</header>;}
async function api(mode,body){
 if(mode==="school")return partnershipRequest("portal",{op:"recruitment",payload:body});
 const r=await fetch("/api/recruitment/"+mode,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)});
 if(!r.ok)throw Object.assign(new Error("request"),{status:r.status});
 return r.json();
}
function errorText(e){
 if(e.message==="pdf")return "Choose a PDF of up to 512 KiB.";
 return ({400:"Check the required fields, links and dates. Applications require a saved career profile.",401:"Sign in again to continue.",403:"Check your sign-in, verified email and permissions.",404:"This opportunity is unavailable.",409:"This record changed or was already submitted. Refresh to check your status."})[e.status]||"Could not confirm your request. Refresh before retrying.";
}
function usePanel(mode,params){
 const [data,set]=useState(null),[message,say]=useState(""),[version,bump]=useState(0),[busy,disable]=useState(false);
 const guard=useRef(false),key=JSON.stringify(params);
 useEffect(()=>{
  let active=true;
  api(mode,JSON.parse(key)).then(result=>{if(active)set({key,version,result});}).catch(err=>{if(active)set({key,version,error:err});});
  return ()=>{active=false;};
 },[key,mode,version]);
 const current=data?.key===key&&data.version===version?data:null;
 function refresh(){bump(n=>n+1);}
 async function run(body,success="Saved.",callback){
  if(guard.current)return;
  guard.current=true;disable(true);say("");
  try{
   const payload=body.file instanceof File?{...body,file:await readPdf(body.file)}:body;
   const result=await api(mode,payload);
   callback?.(result);
   if(body.op!=="resume"){say(success);refresh();}
  }catch(err){say(errorText(err));}finally{guard.current=false;disable(false);}
 }
 const feedback=<div className={row}><p role="status">{busy?"Saving…":!current?"Loading…":message||((mode==="employer"&&params.op==="account"&&[401,403].includes(current.error?.status))?"":current.error?errorText(current.error):"")}</p>
 <Action onClick={()=>{say("");refresh();}}>Refresh</Action></div>;
 return {data:current?.result,error:current?.error,feedback,run,busy};
}
function Pager({page,more,go}){
 return page||more?<div className={row}><Action disabled={!page} onClick={()=>go(page-1)}>Previous</Action>Page {page+1}<Action disabled={!more} onClick={()=>go(page+1)}>Next</Action></div>:null;
}
function External({href,children}){return href?<a className="font-bold text-[#26469b] underline" target="_blank" rel="noreferrer noopener nofollow" href={href}>{children} ↗</a>:null;}
function Profile(){
 const {data,feedback,run,busy}=usePanel("student",{op:"profile"});
 const p=data?.profile||{};
 return <fieldset className={card} disabled={busy}><h2 className={heading}>Career profile</h2>{feedback}
 {data&&<form className={stack} onSubmit={e=>{e.preventDefault();run({op:"saveProfile",...fields(e)},"Career profile saved.");}}>
 <p>Your profile stays private until you apply. Changes affect future applications only.</p>
 <Field name="headline" label="Professional headline" minLength={3} maxLength={120} value={p.headline}/>
 <Field name="skills" label="Skills" minLength={2} maxLength={500} value={p.skills}/>
 <Field name="experience" label="Experience and projects (optional)" area optional maxLength={1500} value={p.experience}/>
 <Field name="portfolio" label="Public portfolio link (optional)" type="url" optional maxLength={500} value={p.portfolio}/>
 <Field name="certificate" label="Shareable certificate link (optional)" type="url" optional maxLength={500} value={p.certificate}/>
 <button className="btn-primary">Save career profile</button></form>}</fieldset>;
}
function Apply({job,run,edit}){
 const {data,feedback}=usePanel("student",{op:"profile"});
 const p=data?.profile;
 if(!data)return feedback;
 if(!p)return <Action onClick={edit}>Create your career profile to apply</Action>;
 return <form className={stack} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  run({op:"apply",job,id:crypto.randomUUID(),letter:f.letter,file:f.file,consent:f.consent==="on"},"Application submitted. Follow progress in My applications.");
 }}>
 <h3 className="font-bold">Your application</h3><p>{p.headline} · {p.skills}</p><p>{p.experience}</p>
 <div className={row}><External href={p.portfolio}>Portfolio</External><External href={p.certificate}>Certificate</External><Action onClick={edit}>Edit profile</Action></div>
 <Field name="letter" area label="Why are you interested?" minLength={20} maxLength={1800}/>
 <Field name="file" type="file" optional accept=".pdf,application/pdf" label="Résumé (optional PDF, up to 512 KiB)"/>
 <label className="block"><input type="checkbox" required name="consent"/> I agree to share my name, account email, career profile, application and attached résumé with this recruiter.</label>
 <button className="btn-primary">Submit application</button></form>;
}
function ApplicationPanel({job,run,edit}){
 const [expanded,toggle]=useState(false);
 return <details onToggle={e=>toggle(e.currentTarget.open)}>
  <summary className="cursor-pointer font-bold text-[#26469b]">Apply now</summary>
  {expanded&&<Apply job={job} run={run} edit={edit}/>}
 </details>;
}
function Board({tab,edit}){
 const mine=["applications","interviews"].includes(tab);
 const [query,search]=useState(""),[page,go]=useState(0);
 const {data,feedback,busy,run}=usePanel("student",mine?{op:"mine",page,filter:tab==="applications"?"all":tab}:{op:"browse",filter:tab,page,query});
 return <fieldset disabled={busy} className={stack}>
 {!mine&&<form className={row} onSubmit={e=>{e.preventDefault();search(fields(e).query.trim());go(0);}}>
 <input aria-label="Search opportunities" className="min-w-0 flex-1 rounded-xl border p-3" name="query" maxLength={100} placeholder="Job title, company or location"/><button className="btn-primary">Search</button></form>}
 {feedback}
 {data?.items.length===0&&<p className={card}>{mine?"Nothing here yet. Check back after you apply.":tab==="campus"?"No matching openings at your verified partner campuses.":"No matching opportunities right now."}</p>}
 {data?.items.map(x=>mine?<article className={card} key={x.id}>
 <h2 className={heading}>{x.title}</h2><p>{x.org} · <strong className="capitalize">{x.stage}</strong> · {when(x.changed)}</p>
 {x.note&&<p>Recruiter note · {x.note}</p>}
 {x.invite?<Link className="btn-primary" href={x.invite}>Open interview · {when(x.starts_at)}</Link>:x.stage==="interview"&&<p>This interview link is unavailable. Check Meetings for an accepted invitation.</p>}
 {!terminal(x.stage)&&<Action onClick={()=>window.confirm("Withdraw permanently? This removes your application details and résumé. Existing meetings are managed separately.")&&run({op:"withdraw",id:x.id,revision:x.revision},"Application withdrawn.")}>Withdraw</Action>}
 </article>:<article className={card} key={x.id}>
 <p className="font-semibold text-[#26469b]">{x.campus?"Campus · ":""}{x.org}</p><h2 className={heading}>{x.info.title}</h2>
 <p>{x.info.type} · {x.info.location} · {x.info.arrangement}</p><p>{x.info.pay}</p><p>Closes {when(x.deadline)}</p>
 <p className="whitespace-pre-wrap">{x.info.description}</p>
 {x.company&&<details><summary>About {x.org}</summary><p>{x.company.about}</p><External href={x.company.website}>Company website</External></details>}
 <Action onClick={()=>run({op:"save",job:x.id,saved:!x.saved},x.saved?"Removed from saved jobs.":"Job saved.")}>{x.saved?"Unsave":"Save job"}</Action>
 {x.stage?<p>Application · {x.stage}</p>:<ApplicationPanel job={x.id} run={run} edit={edit}/>}
 </article>)}
 <Pager page={page} more={data?.more} go={go}/>
 </fieldset>;
}
export function Jobs(){
 const {user,loading}=useAuth(),[tab,select]=useState("all");
 useEffect(()=>{if(new URLSearchParams(window.location.search).has("applications")){const t=setTimeout(()=>select("applications"),0);return ()=>clearTimeout(t);}},[]);
 return <main className={stack}><Banner title="Jobs and internships"><p>Find your next opportunity on campus or with a verified employer.</p></Banner>
 {!loading && !user && (<div className={row}><Link className="btn-secondary" href="/employers">Employer dashboard</Link><Link className="btn-secondary" href="/institutions/dashboard">School recruitment</Link></div>)}
 {loading?<p>Checking account…</p>:!user?<Link className="btn-primary" href="/login">Sign in to browse jobs</Link>:user.role!=="student"?<p>Use a verified student account to browse and apply.</p>:<>
 <nav className={row}>{Object.entries({all:"Discover",campus:"Campus jobs",placements:"Internships & co-op",saved:"Saved",applications:"My applications",interviews:"Interviews",profile:"Career profile"}).map(([k,label])=>
 <button key={k} className={tab===k?"btn-primary":"btn-secondary"} aria-pressed={tab===k} onClick={()=>select(k)}>{label}</button>)}</nav>
 {tab==="profile"?<Profile key={user.id??user.userId}/>:<Board key={(user.id??user.userId)+tab} tab={tab} edit={()=>select("profile")}/>}</>}
 </main>;
}
function Candidate({x,job,run}){
 const [state,choose]=useState(""),p=x.details;
 const base={id:x.id,job,revision:x.revision};
 return <article className={card}>
 <h3 className={heading}>{p.name} · {x.stage}</h3><p>{p.email}</p><p>{p.headline}</p>
 <p>Skills · {p.skills}</p><p>{p.experience}</p><p className="whitespace-pre-wrap">{p.letter}</p>
 <div className={row}><External href={p.portfolio}>Portfolio</External><External href={p.certificate}>Certificate</External>
 {x.attached&&<Action onClick={()=>run({...base,op:"resume"},"",r=>download(r.file,"resume.pdf"))}>Download résumé</Action>}</div>
 {x.note&&<p>Shared note · {x.note}</p>}
 {!terminal(x.stage)&&<form className={stack} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  if(window.confirm("Send this decision and note to the applicant?"))run({...base,op:"decision",state,note:f.note,url:f.url||""},"Decision recorded.");
 }}>
 <label className="block font-bold">Review<select required className={field} value={state} onChange={e=>choose(e.target.value)}>
 <option value="">Choose next step</option>{x.stage!=="shortlisted"&&<option value="shortlisted">Shortlist</option>}
 <option value="interview">Invite to interview</option><option value="hired">Mark hired</option><option value="declined">Decline</option></select></label>
 {state==="interview"&&<><p>Schedule a one-on-one meeting through a TuLinkUp host account. Create a separate share link for this applicant.</p>
 <Field name="url" label="TuLinkUp meeting invitation URL" type="url"/></>}
 <Field name="note" label="Message to applicant (optional)" area optional maxLength={500}/>
 <button className="btn-primary">Send decision</button></form>}
 </article>;
}
function Network({mode}){
 const [page,go]=useState(0);
 const {data,feedback,run,busy}=usePanel(mode,{op:"network",page});
 return <fieldset disabled={busy} className={stack}>
 <p>When both sides agree, the company’s public posts also appear in Campus jobs. Student records remain private.</p>
 {feedback}
 {data?.items.length===0&&<p>No partners or invitations here yet.</p>}
 {data?.items.map(x=><div className={card} key={x.id}>
 <strong>{x.name}</strong> <External href={x.website}>Company site</External>
 <div className={row}>{x.accepted===null?<Action onClick={()=>run({op:"partner",id:x.id,state:"invite"},"Invitation added to the employer dashboard.")}>Invite to partner</Action>:<>
 <p>{x.accepted?"Active partnership":"Pending invitation"}</p>
 {!x.accepted&&mode==="employer"&&<Action onClick={()=>run({op:"partner",id:x.id,state:"accept"},"Partnership active.")}>Accept</Action>}
 <Action onClick={()=>window.confirm("Remove this partnership or invitation?")&&run({op:"partner",id:x.id,state:"remove"},"Removed.")}>Remove</Action></>}</div>
 </div>)}
 <Pager page={page} more={data?.more} go={go}/></fieldset>;
}
export function Recruiter({mode}){
 const [network,show]=useState(false);
 return <div className={stack}><div className={row}><Action onClick={()=>show(false)}>Recruitment</Action><Action onClick={()=>show(true)}>{mode==="school"?"Employer partnerships":"School partnerships"}</Action></div>
 {network?<Network mode={mode}/>:<Postings mode={mode}/>}</div>;
}
function Postings({mode}){
 const [job,open]=useState(null),[page,go]=useState(0);
 const {data,feedback,run,busy}=usePanel(mode,job?{op:"candidates",job:job.id,page}:{op:"jobs",page});
 return <fieldset disabled={busy} className={stack}><h2 className={heading}>Jobs &amp; recruitment</h2>
 {job?<div className={row}><Action onClick={()=>{open(null);go(0);}}>← All postings</Action><strong>{job.info.title}</strong></div>:
 <details className={card}><summary className="cursor-pointer font-bold text-[#26469b]">+ Post an opportunity</summary>
 <p>{mode==="school"?"Visible to verified students of your connected campus.":"Visible to verified TuLinkUp students."} Published details are fixed. Close and repost to make corrections.</p>
 <form className={stack} onSubmit={e=>{
  e.preventDefault();const f=fields(e),form=e.currentTarget;
  run({...f,op:"publish",id:crypto.randomUUID(),deadline:sessionTime(f.deadline)},"Opportunity published.",()=>{form.reset();go(0);});
 }}>
 <Field name="title" label="Title" minLength={3} maxLength={110}/>
 <Field name="type" label="Opportunity type" choices={["Full-time","Part-time","Internship","Co-op","Contract",...(mode==="school"?["Campus event"]:[])]}/>
 <Field name="arrangement" label="Work setting" choices={["On-site","Remote","Hybrid"]}/>
 <Field name="location" label="Location and eligibility" maxLength={100}/>
 <Field name="pay" label="Compensation including currency or event cost" maxLength={120}/>
 <Field name="description" label="Description, requirements and how to participate" area rows={6} minLength={30} maxLength={3500}/>
 <Field name="deadline" label="Application deadline in local time (within 180 days)" type="datetime-local"/>
 <button className="btn-primary">Publish</button></form></details>}
 {feedback}
 {!data?.items?.length&&data&&<p className={card}>{job?"No applications to review.":"No postings yet."}</p>}
 {data?.items.map(x=>job?<Candidate key={x.id+x.revision} x={x} job={job.id} run={run}/>:<article key={x.id} className={card}>
 <h3 className={heading}>{x.info.title}</h3><p>{x.closed?"Closed":"Open"} · {when(x.deadline)} · {x.info.type}</p>
 <p>{x.total} applications · {x.shortlisted} shortlisted · {x.interviews} interviewing · {x.hired} hired</p>
 <div className={row}><Action onClick={()=>{open(x);go(0);}}>Review applicants</Action>
 {!x.closed&&<Action onClick={()=>window.confirm("Close this posting to new applications?")&&run({op:"close",job:x.id},"Posting closed.")}>Close posting</Action>}</div></article>)}
 <Pager page={page} more={data?.more} go={go}/></fieldset>;
}
export function Employer(){
 const [login,show]=useState(false);
 const {data,feedback,run,busy,error}=usePanel("employer",{op:"account"});
 useEffect(()=>{const h=new URLSearchParams(window.location.hash.slice(1));if(h.has("login")){
  const timer=setTimeout(()=>show(true),0);return ()=>clearTimeout(timer);
 }},[]);
 return <fieldset disabled={busy} className={stack}>
 <Banner title="Recruit with TuLinkUp"><p>Find students for internships, co-op placements and jobs. Use your work email to register or return to your dashboard.</p></Banner>
 {login?<section className={card}><h2 className={heading}>Confirm employer sign-in</h2>
 <Action onClick={()=>run({op:"exchange",token:new URLSearchParams(window.location.hash.slice(1)).get("login")},"Signed in.",()=>{window.history.replaceState(null,"","/employers");show(false);})}>Continue to employer dashboard</Action>
 <Link href="/employers" onClick={()=>show(false)}>Request another link</Link></section>:!data&&error&&<form className={card} onSubmit={e=>{
  e.preventDefault();run({op:"request",email:fields(e).email},"Check your work inbox for a private sign-in link. Allow a minute before requesting another.");
 }}>
 <Field name="email" label="Work email" type="email" maxLength={254}/>
 <p>Use an address on your company website domain. New employers need TuLinkUp approval to post jobs.</p>
 <button className="btn-primary">Email me a sign-in link</button>
 </form>}
 {feedback}
 {data&&!login&&<>
 <div className={row}><strong>{data.email} · {data.state}</strong><Action onClick={()=>run({op:"logout"},"Signed out.")}>Sign out</Action></div>
 {data.reason&&<p>Review message · {data.reason}</p>}
 {["new","declined"].includes(data.state)?<form className={card} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  run({...f,op:"register",revision:data.revision,consent:f.consent==="on"},"Submitted for review.");
 }}>
 <h2 className={heading}>Company registration</h2>
 <Field name="name" label="Company name" value={data.profile?.name} minLength={2} maxLength={120}/>
 <Field name="website" label="Official website including https://" type="url" value={data.profile?.website} maxLength={500}/>
 <Field name="representative" label="Your name" value={data.profile?.representative} minLength={2} maxLength={100}/>
 <Field name="role" label="Job title" value={data.profile?.role} maxLength={80}/>
 <Field name="about" label="Company overview for applicants" area minLength={20} maxLength={800} value={data.profile?.about}/>
 <label className="block"><input type="checkbox" name="consent" required/> I am authorized to recruit for this company and will use applicant information only for recruitment.</label>
 <button className="btn-primary">Submit for approval</button></form>:
 data.state==="approved"?<><h2 className={heading}>{data.profile.name}</h2><Recruiter mode="employer"/></>:<p>{data.state==="pending"?"Your registration is under review.":"Recruitment access is suspended."}</p>}
 </>}</fieldset>;
}
export function EmployerReview(){
 const [page,go]=useState(0);
 const {data,feedback,run,busy}=usePanel("admin",{op:"employers",page});
 return <fieldset disabled={busy} className={stack}>
 <h1 className={heading}>Employer approvals</h1>
 <p>Verify the company and the representative’s authority independently before approval. The sign-in link verifies access to the mailbox only.</p>
 {feedback}
 {data?.items.length===0&&<p>No registrations to review.</p>}
 {data?.items.map(x=><form key={x.id+x.revision} className={card} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  if(window.confirm("Confirm employer status change? Suspension closes all open postings."))run({...f,op:"verify",id:x.id,revision:x.revision},"Review saved.");
 }}>
 <h2 className={heading}>{x.profile.name} · {x.state}</h2>
 <p>{x.profile.representative} · {x.profile.role} · {x.email}</p>
 <External href={x.profile.website}>Visit website</External><p>{x.profile.about}</p>
 <Field name="state" label="New status" choices={x.state==="pending"?["approved","declined"]:x.state==="approved"?["suspended"]:["approved"]}/>
 <Field name="note" label="Message visible to the employer" area minLength={3} maxLength={500}/>
 <button className="btn-primary">Save review</button></form>)}
 <Pager page={page} more={data?.more} go={go}/></fieldset>;
}

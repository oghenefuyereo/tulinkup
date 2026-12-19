"use client";
import AuthCard from "@/components/AuthCard";
import dynamic from "next/dynamic";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {ShareJob,RoleSummary,CompanyLogo} from "./JobSharing";
import EmployerBrandLogo from "./EmployerBrandLogo";
import {AdminEmployerSupport} from "./EmployerSupportInbox";
import {savedCompanyLogo} from "@/lib/employerBrand.mjs";
import {useJobPage,useJobTab} from "./JobBrowseProvider";
import {initialSearch,previewFields} from "@/lib/jobBrowse.mjs";
import {jobPath} from "@/lib/jobLinks.mjs";
import {useEffect,useState,useRef} from "react";
import {useAuth} from "@/context/AuthContext";
import {partnershipRequest} from "@/lib/partnershipRequest";
import {draftRequirements} from "@/lib/draftRequirements.mjs";
import {sessionTime,localInput} from "@/lib/courseSessionTime.mjs";
import {readPdf,download} from "./campus/PeerApplications";

const Thread=dynamic(()=>import("./RecruitmentThread"),{ssr:false,loading:()=> <p>Loading conversation…</p>});
function Conversation({x,mode,initiallyOpen=false}){
 const [open,toggle]=useState(initiallyOpen);
 if(x.stage==="withdrawn")return null;
 return <div className={stack}>
  <Action aria-expanded={open} onClick={()=>toggle(!open)}>{open?"Close conversation":"Messages & interview"}{!open&&Number(x.unread)>0?" · "+x.unread+" unread":""}</Action>
  {open&&<Thread Report={Report} mode={mode} id={x.id} request={api}/>}
 </div>;
}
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
 if(!r.ok){
  if(mode==="employer"&&r.status===401&&window.location.pathname==="/dashboard/employer")window.location.replace("/employers");
  throw Object.assign(new Error("request"),{status:r.status});
 }
 return r.json();
}
function errorText(e){
 if(e.message==="pdf")return "Choose a PDF of up to 512 KiB.";
 return ({400:"Check the required fields, links and dates. Applications require a saved career profile.",401:"Sign in again to continue.",403:"Check your sign-in, verified email and permissions.",404:"This opportunity is unavailable.",409:"This record changed or was already submitted. Refresh to check your status."})[e.status]||"Could not confirm your request. Refresh before retrying.";
}
function usePanel(mode,params,enabled=true){
 const [data,set]=useState(null),[message,say]=useState(""),[version,bump]=useState(0),[busy,disable]=useState(false);
 const guard=useRef(false),key=JSON.stringify(params);
 useEffect(()=>{
  if(!enabled)return;
  let active=true;
  api(mode,JSON.parse(key)).then(result=>{if(active)set({key,version,result});}).catch(err=>{if(active)set({key,version,error:err});});
  return ()=>{active=false;};
 },[key,mode,version,enabled]);
 const current=enabled&&data?.key===key&&(data.version===version||params.op==="account"&&data.result)?data:null;
 function refresh(){bump(n=>n+1);}
 async function run(body,success="Saved.",callback){
  if(guard.current)return;
  guard.current=true;disable(true);say("");
  try{
   const payload=body.file instanceof File?{...body,file:await readPdf(body.file)}:body;
   const result=await api(mode,payload);
   callback?.(result);
   if(body.op!=="resume"){if(["logout","revokeAccess","exchange","password","setPassword"].includes(body.op))set(null);say(typeof success==="function"?success(result):success);refresh();}
  }catch(err){
   if(err.status===428)say("Enter a fresh authenticator code or your one-time recovery code. Wait for a new code if you just used one.");
   else if(body.op==="beginSetup"&&err.status===403)say("Check your current password.");
   else if(err.status===429)say("Too many attempts. Try again later.");
   else if(body.op==="password"&&[400,403].includes(err.status))say("Check your work email and password or request a sign-in link.");
   else if(["exchange","setPassword"].includes(body.op)&&[400,403].includes(err.status))say("Check the invited work email or request a fresh link.");
   else if(body.op==="inviteRecruiter")say(err.status===409?"An invitation or membership already exists.":"Use a different work address on your company domain. Wait before retrying if you’ve sent several invitations.");
   else if(body.op==="decision"&&err.status===409)say("Refresh the application. Cancel or end any active interview before changing the decision.");
   else if(body.op==="addAlert"&&err.status===409)say("This search is already saved or you have five alerts. Check Job alerts.");
   else if(body.op==="editJob"&&err.status===400)say("Check the posting details and choose a future deadline within 180 days.");
   else if(body.op==="saveBrand"&&err.status===400)say("Check the profile fields and choose a still logo up to 512 KiB and 4 megapixels.");
   else if(body.op==="request"&&err.status===400)say("Enter a valid company email address.");
   else {say(errorText(err)); if(mode==="student"&&params.op==="detail")refresh();}
  }finally{guard.current=false;disable(false);}
 }
 const feedback=<div className={row}><p role="status">{busy?"Saving…":!current?"Loading…":message||((mode==="employer"&&params.op==="account"&&[401,403].includes(current.error?.status))?"":current.error?errorText(current.error):"")}</p>
 {(mode!=="student"||params.op!=="detail"||current?.error)&&<Action onClick={()=>{say("");refresh();}}>{mode==="student"&&params.op==="detail"?"Retry":params.op==="account"?"Refresh status":"Refresh"}</Action>}</div>;
 return {data:current?.result,lastData:enabled&&data?.key===key?data.result:undefined,error:current?.error,feedback,run,busy,message,refresh};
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
function Sample({item}){
 return <div className="min-w-0 space-y-1 break-words">
 <strong>{item.title}</strong>
 {item.certificate?<p>Certificate · {when(item.issued)} · <External href={"/verify-course/"+item.certificate}>Verify certificate</External></p>:
 <><p>Project · {item.course}</p><p className="whitespace-pre-wrap">{item.summary}</p><External href={item.url}>Visit project</External></>}
 </div>;
}
function Picker({selected,change}){
 const [page,go]=useState(0);
 const {data,feedback}=usePanel("student",{op:"samples",page});
 return <fieldset className={card}><legend className="font-bold">TuLinkUp work samples (optional) · {selected.length}/3</legend>
 <p>Choose saved projects or certificates you have enabled for sharing. Grades, feedback and submission files stay private.</p>
 {feedback}
 {data&&!data.items.length&&<p>No items on this page. <Link href="/courses/learning" target="_blank" className="underline">Open My learning</Link></p>}
 {data?.items.map(x=><div key={x.version} className="flex items-start gap-3 border-t py-3">
 <input type="checkbox" className="mt-1 size-5 shrink-0" aria-label={"Attach "+x.content.title}
 checked={selected.some(y=>y.version===x.version)} disabled={selected.length>=3&&!selected.some(y=>y.version===x.version)}
 onChange={e=>change(e.target.checked?[...selected,x]:selected.filter(y=>y.version!==x.version))}/>
 <Sample item={x.content}/></div>)}
 <Pager page={page} more={data?.more} go={go}/>
 {selected.length>0&&<div className="space-y-2 rounded-xl bg-slate-50 p-3">
 {selected.map(x=><div className={row} key={x.version}>{x.content.title}<Action onClick={()=>change(selected.filter(y=>y!==x))}>Remove</Action></div>)}
 <p>Changing a project version or turning off certificate sharing removes that item from applications. You can also remove all attached samples in My applications.</p>
 <label key={selected.map(x=>x.version).join()}><input name="sampleConsent" required type="checkbox"/> I agree to share the selected items and their links with this recruiter for this application.</label>
 </div>}</fieldset>;
}
function ReviewSamples({id,mode,teamId}){
 const {data,feedback}=usePanel(mode,{op:"work",id,...(teamId?{teamId}:{})});
 return <section className={card}><h4 className="font-bold">Selected work samples</h4>{feedback}
 {data&&!data.items.length&&<p>No samples remain available.</p>}
 {data?.items.map((x,i)=><Sample key={i} item={x}/>)}</section>;
}
function Apply({job,run,edit}){
 const [selected,change]=useState([]);
 const {data,feedback}=usePanel("student",{op:"profile"});
 const p=data?.profile;
 if(!data)return feedback;
 if(!p)return <Action onClick={edit}>Create your career profile to apply</Action>;
 return <form className={stack} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  run({op:"apply",job,id:crypto.randomUUID(),...(selected.length?{samples:selected.map(({kind,version})=>({kind,version})),sampleConsent:f.sampleConsent==="on"}:{}),letter:f.letter,file:f.file,consent:f.consent==="on"},"Application submitted. Follow progress in My applications.");
 }}>
 <h3 className="font-bold">Your application</h3><p>{p.headline} · {p.skills}</p><p>{p.experience}</p>
 <div className={row}><External href={p.portfolio}>Portfolio</External><External href={p.certificate}>Certificate</External><Action onClick={edit}>Edit profile</Action></div>
 <Picker selected={selected} change={change}/>
 <Field name="letter" area label="Why are you interested?" minLength={20} maxLength={1800}/>
 <Field name="file" type="file" optional accept=".pdf,application/pdf" label="Résumé (optional PDF, up to 512 KiB)"/>
 <label className="block"><input type="checkbox" required name="consent"/> I agree to share my name, account email, career profile, application and attached résumé with this recruiter.</label>
 <button className="btn-primary">Submit application</button></form>;
}
function ApplicationPanel({job,run,edit}){
 const [expanded,toggle]=useState(false);
 return <details onToggle={e=>toggle(e.currentTarget.open)}>
  <summary className="btn-primary cursor-pointer list-none">Apply now</summary>
  {expanded&&<Apply key={job} job={job} run={run} edit={edit}/>}
 </details>;
}
export function JobAccess({id,published,job}){
 const {user,loading}=useAuth();
 const wrap=controls=>job?<RoleSummary job={job}>{controls}</RoleSummary>:controls;
 if(loading)return wrap(<p role="status">Checking application access…</p>);
 if(!user)return wrap(<div className={row}><Link className="btn-primary" href={"/login?job="+id}>{published?"Log in to apply":"Student sign-in"}</Link><Link href="/register" className="btn-secondary">Create a student account</Link></div>);
 if(!["student","tutor"].includes(user.role))return wrap(<p>Only verified personal accounts can apply.</p>);
 return <StudentJob key={id} id={id} published={published} job={job}/>;
}
function StudentJob({id,job}){
 const [editing,edit]=useState(false);
 const {data,feedback,error,busy,run}=usePanel("student",{op:"detail",id});
 if(error?.status===404)return job?<RoleSummary job={job}><p>This opportunity is closed or unavailable to your account.</p></RoleSummary>:<p className={card}>This opportunity is closed or unavailable to your account.</p>;
 if(!data)return job?<RoleSummary job={job}>{feedback}</RoleSummary>:feedback;
 const detail=job||data;
 return <RoleSummary job={detail} footer={<Report id={id}/>}>
  {editing?<><Profile/><Action onClick={()=>edit(false)}>Return to application</Action></>:<fieldset className="min-w-0 space-y-3" disabled={busy}>
   {feedback}
   <div className="flex flex-wrap items-start gap-3">
    {data.stage?<p>Application · {data.stage}</p>:<ApplicationPanel job={id} run={run} edit={()=>edit(true)}/>}
    <Action onClick={()=>run({op:"save",job:id,saved:!data.saved},data.saved?"Removed from saved jobs.":"Job saved.")}>{data.saved?"Unsave":"Save"}</Action>
    {job&&<ShareJob id={id} title={detail.info.title+" at "+detail.company.name}/>}
   </div>
  </fieldset>}
 </RoleSummary>;
}
function BrandManager({panel}){
 const {data,feedback,busy,run}=panel;
 return <>
  <section id="company-profile" className={card}>
   <h2 className={heading}>Company profile</h2>{feedback}
   {data&&<>
    <div className="flex items-center gap-3"><EmployerBrandLogo name={data.name} src={savedCompanyLogo(data.logo)} size={64}/><div className="min-w-0"><p className="font-bold">{data.name}</p><p className="text-sm text-slate-600">{data.visible?"Public":"Private"}{!data.logo?" · No logo uploaded":""}</p></div></div>
    {data.visible&&<><Link className="btn-secondary" href={jobPath(data.id,true)}>View company page</Link><ShareJob company id={data.id} title={data.name+" careers"}/></>}
    <BrandEditor key={data.revision} company={data} run={run} busy={busy}/>
   </>}
  </section>

 </>;
}
function BrandEditor({company,run,busy}){
 const [preview,set]=useState(savedCompanyLogo(company.logo));
 const [message,warn]=useState(""),[reading,wait]=useState(false),[image,change]=useState("keep");
 const [visible,publish]=useState(company.visible);
 async function choose(e){
  const file=e.target.files?.[0];
  if(!file)return;
  e.target.value="";
  if(!["image/png","image/webp","image/jpeg"].includes(file.type)||file.size>524288||!file.size){warn("Choose a PNG, JPEG or WebP up to 512 KiB.");return;}
  wait(true);warn("");
  try{
   const reader=new FileReader();
   const url=await new Promise((resolve,reject)=>{reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
   set(url);change("replace");
  }catch{warn("Could not open this image.");}finally{wait(false);}
 }
 return <details open={!company.profile.about}>
  <summary className="cursor-pointer font-bold text-[#26469b]">Edit profile and visibility</summary>
  <form onSubmit={e=>{
   e.preventDefault();
   if(company.visible&&!visible&&!window.confirm("Hide your profile and turn off all public job links? You can re-enable each job later."))return;
   run({...fields(e),op:"saveBrand",revision:company.revision,visible,image,logo:image==="replace"?preview.split(",")[1]:""},visible?"Company profile published. Choose which jobs to share below.":"Company profile saved privately.");
  }}>
   <fieldset disabled={busy||reading} className="mt-4 min-w-0 space-y-4">
    <p>{company.website} · Your approved name and website appear on your public profile.</p>
    <EmployerBrandLogo name={company.name} src={preview} size={96} preview/>
    <label className="block font-semibold">Company logo (PNG, JPEG or WebP up to 512 KiB)
     <input className={field} type="file" accept="image/jpeg,image/webp,image/png" onChange={choose}/></label>
    {(preview||company.logo&&image!=="remove")&&<Action onClick={()=>{set("");change("remove");warn("");}}>Remove logo</Action>}
    {message&&<p role="alert">{message}</p>}
    <Field name="industry" optional label="Industry" maxLength={80} value={company.profile.industry}/>
    <Field name="location" optional label="Head office location" maxLength={100} value={company.profile.location}/>
    <Field name="about" area rows={5} label="About the company" minLength={10} maxLength={1200} value={company.profile.about}/>
    <p>Use public information only. Do not include personal contact details or private documents.</p>
    <label className="block font-semibold"><input type="checkbox" checked={visible} onChange={e=>publish(e.target.checked)}/> Publish this company profile on the web</label>
    <p>Public pages can appear in search results. Jobs stay student-only until you enable public sharing for each one.</p>
    <button className="btn-primary">{visible?"Save public profile":"Save privately"}</button>
   </fieldset>
  </form>
 </details>;
}
function SearchFilters({tab,apply,run,values}){
 const [reset,clear]=useState(0);
 function submit(e){
  e.preventDefault();
  const f=fields(e);
  f.query=f.query.trim();f.location=f.location.trim();
  apply(f);
  if(e.nativeEvent.submitter?.value==="alert"){
   const criteria={...f};delete criteria.sort;
   run({op:"addAlert",filter:tab,...criteria,consent:true},"Alert saved. Manage it under Job alerts.");
  }
 }
 return <form key={reset} onSubmit={submit} className={card}>
  <div className="grid gap-3 sm:grid-cols-2">
   <Field optional name="query" value={values.query} label="Keywords" placeholder="Job title, company or skill" maxLength={100}/>
   <Field optional name="location" value={values.location} label="Location or eligibility" placeholder="City, province or country" maxLength={100}/>
   <label className="font-semibold">Opportunity type<select className={field} name="type" defaultValue={values.type}>
    <option value="">Any type</option>
    {(tab==="placements"?["Internship","Co-op"]:["Full-time","Part-time","Contract","Internship","Co-op","Campus event"]).map(v=><option key={v}>{v}</option>)}
   </select></label>
   <label className="font-semibold">Work setting<select className={field} name="arrangement" defaultValue={values.arrangement}>
    <option value="">Any setting</option><option>Remote</option><option>Hybrid</option><option>On-site</option>
   </select></label>
   <label className="font-semibold">Posted<select className={field} name="days" defaultValue={values.days}>
    <option value="">Any time</option><option value="1">Past 24 hours</option><option value="7">Past week</option><option value="30">Past 30 days</option>
   </select></label>
   <label className="font-semibold">Sort by<select className={field} name="sort" defaultValue={values.sort}>
    <option value="newest">Newest first</option><option value="deadline">Closing soon</option>
   </select></label>
  </div>
  <div className={row}><button type="submit" className="btn-primary">Search</button>
   <Action onClick={()=>{clear(n=>n+1);apply(initialSearch);}}>Clear filters</Action></div>
  {tab!=="saved"&&<div className="space-y-2 border-t pt-3">
   <p className="text-sm">Get up to one email a day when new jobs match your searches. Pause or delete them in Job alerts.</p>
   <button type="submit" className="btn-secondary" value="alert">Email me new matches</button>
  </div>}
 </form>;
}
function AlertSettings({changed}){
 const {data,busy,run,feedback}=usePanel("student",{op:"alerts"});
 return <fieldset className={card} disabled={busy}>
  <h2 className={heading}>My job alerts</h2>
  <p>Save up to five searches with “Email me new matches”. We combine them into one email when new opportunities are available. Resuming starts from today.</p>
  {feedback}
  {data?.items.length===0&&<p>No alerts yet. Set one in Discover, Campus jobs or Internships &amp; co-op.</p>}
  {data?.items.map(({id,criteria:c,enabled})=><article key={id} className="space-y-3 rounded-xl border p-4">
   <h3 className="font-semibold">{[{all:"All jobs",campus:"Campus jobs",placements:"Internships & co-op"}[c.filter],c.query,c.type,c.arrangement,c.location,c.days&&("Past "+c.days+" days")].filter(Boolean).join(" · ")}</h3>
   <div className={row}><strong>{enabled?"Active":"Paused"}</strong>
    <Action onClick={()=>run({op:enabled?"pauseAlert":"resumeAlert",id},enabled?"Alert paused.":"Alert resumed.",changed)}>{enabled?"Pause":"Resume"}</Action>
    <Action onClick={()=>window.confirm("Delete this alert?")&&run({op:"deleteAlert",id},"Alert deleted.",changed)}>Delete</Action></div>
  </article>)}
 </fieldset>;
}
function Alerts(){
 const [revision,refresh]=useState(0);
 return <div className={stack}><AlertSettings changed={()=>refresh(n=>n+1)}/>
  <h2 className={heading}>New matches</h2><Board key={revision} tab="matches"/></div>;
}
function EditPosting({job,mode,run}){
 const [editing,toggle]=useState(false);
 if(!editing)return <Action onClick={()=>toggle(true)}>Edit posting</Action>;
 const info=job.info;
 return <form className="space-y-4 rounded-xl border p-4" onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  if(job.shared&&!window.confirm("Publish these changes on the public job page?"))return;
  run({...f,op:"editJob",id:job.id,revision:job.revision,deadline:sessionTime(f.deadline)},"Posting updated.",()=>toggle(false));
 }}>
  <h3 className={heading}>Edit posting</h3>
  <p>The link and existing applications will stay in place. Applicants will see the updated title. Post a new opportunity for a different role.</p>
  <Field name="title" label="Title" value={info.title} minLength={3} maxLength={110}/>
  <Field name="type" label="Opportunity type" value={info.type} choices={["Full-time","Part-time","Internship","Co-op","Contract",...(mode==="school"?["Campus event"]:[])]}/>
  <Field name="arrangement" label="Work setting" value={info.arrangement} choices={["On-site","Remote","Hybrid"]}/>
  <Field name="location" label="Location and eligibility" value={info.location} maxLength={100}/>
  <Field name="pay" label="Compensation including currency or event cost" value={info.pay} maxLength={120}/>
  <Field name="description" label="Description and requirements" value={info.description} area rows={7} minLength={30} maxLength={3500}/>
  <Field name="deadline" label="Local deadline within 180 days" type="datetime-local" value={localInput(new Date(job.deadline))}/>
  <div className={row}><button className="btn-primary">Save changes</button><Action onClick={()=>toggle(false)}>Cancel</Action></div>
 </form>;
}
function Board({tab}){
 const mine=["applications","interviews"].includes(tab);
 const {filters,search,page,go}=useJobPage(tab);
 const {data,feedback,busy,run}=usePanel("student",mine?{op:"mine",page,filter:tab==="applications"?"all":tab}:{op:"browse",filter:tab,page,...filters});
 return <fieldset disabled={busy} className={stack}>
 {!mine&&tab!=="matches"&&<SearchFilters tab={tab} apply={search} values={filters} run={run}/>}
 {feedback}
 {data?.items.length===0&&<p className={card}>{mine?"Nothing here yet. Check back after you apply.":tab==="campus"?"No matching openings at your verified partner campuses.":"No matching opportunities right now."}</p>}
 {data?.items.map(x=>mine?<article className={card} key={x.id}>
 <h2 className={heading}>{x.title}</h2><p>{x.org} · <strong className="capitalize">{x.stage}</strong> · {when(x.changed)}</p>
 {x.note&&<p>Recruiter note · {x.note}</p>}
 {x.invite?<Link className="btn-primary" href={x.invite}>Open interview · {when(x.starts_at)}</Link>:x.stage==="interview"&&!x.native_call&&<p>This interview link is unavailable. Check Meetings for an accepted invitation.</p>}
 {x.has_samples&&<Action onClick={()=>window.confirm("Remove all selected work samples from this application? Your career profile links and application will remain.")&&run({op:"removeSamples",id:x.id},"Work samples removed.")}>Remove attached work samples</Action>}
 {x.moderated?<p>TuLinkUp removed this posting.</p>:<><Conversation x={x} mode="student"/>{x.stage!=="withdrawn"&&<Report id={x.job_id}/>}</>}
 {!terminal(x.stage)&&<Action onClick={()=>window.confirm("Withdraw permanently? This removes your application details and résumé. Existing meetings are managed separately.")&&run({op:"withdraw",id:x.id,revision:x.revision},"Application withdrawn.")}>Withdraw</Action>}
 </article>:<JobPreview key={x.id} job={x} run={run}/>)}
 <Pager page={page} more={data?.more} go={go}/>
 </fieldset>;
}
function JobPreview({job:x,run}){
 const preview=previewFields(x);
 return <article className="panel relative min-w-0 break-words">
  <Link href={jobPath(x.id)} prefetch={false}
    className="group block rounded-2xl p-4 transition-colors hover:bg-[#f7f9ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#26469b] sm:p-5">
   <div className="flex items-start gap-3">
    <div className="hidden sm:block"><CompanyLogo company={x.company||{name:x.org}}/></div>
    <div className="min-w-0 flex-1 space-y-1">
     <h2 className="text-lg font-bold leading-snug text-[#173472] group-hover:underline sm:text-xl">{preview.title} <span aria-hidden="true">↗</span></h2>
     <p className="text-sm font-semibold text-[#26469b]">{x.org||x.company?.name}
      {x.campus?" · Campus":x.company?.id?" · Approved employer":""}</p>
     {preview.summary&&<p className="text-sm text-slate-700">{preview.summary}</p>}
    </div>
   </div>
   <div className="mt-3 min-h-12 space-y-1 pr-24">
    {preview.pay&&<p className="font-bold text-[#173472]">{preview.pay}</p>}
    {preview.closes&&<p className="text-sm text-slate-600">Closes <time dateTime={x.deadline}>{preview.closes}</time></p>}
    {x.stage&&<p className="text-sm text-slate-600">Application · {x.stage}</p>}
   </div>
  </Link>
  <button type="button" aria-pressed={Boolean(x.saved)} aria-label={"Save "+preview.title}
   className="absolute bottom-4 right-4 min-h-11 rounded-xl border border-[#dbe2ee] bg-white px-3 text-sm font-semibold text-[#26469b] hover:bg-[#eef2fc] focus-visible:outline-2 sm:bottom-5 sm:right-5"
   onClick={()=>run({op:"save",job:x.id,saved:!x.saved},x.saved?"Removed from saved jobs.":"Job saved.")}>{x.saved?"Unsave":"Save"}</button>
 </article>;
}

export function Jobs(){
 const {user,loading}=useAuth(),{tab,select}=useJobTab();
 const query=useSearchParams();
 useEffect(()=>{const q=query;const target=q.get("tab")||(q.has("alerts")?"alerts":q.has("applications")?"applications":null);if(["all","campus","placements","saved","alerts","applications","interviews","profile","reports"].includes(target)){const t=setTimeout(()=>select(target),0);return ()=>clearTimeout(t);}},[query,select]);
 function chooseTab(next){
  // Keep a legacy email deep link from overriding a later tab selection on Back.
  if(query.has("tab")||query.has("alerts")||query.has("applications")){
   const url=new URL(window.location.href);
   url.searchParams.delete("alerts");
   url.searchParams.delete("applications");
   url.searchParams.set("tab",next);
   window.history.replaceState(null,"",url.pathname+url.search+url.hash);
  }
  select(next);
 }
 return <main className={stack}><Banner title="Jobs and internships"><p>Find your next opportunity on campus or with a verified employer.</p></Banner>
 {!loading && !user && (<div className={row}><Link className="btn-secondary" href="/employers">Employer dashboard</Link><Link className="btn-secondary" href="/institutions/dashboard">School recruitment</Link></div>)}
 {loading?<p>Checking account…</p>:!user?<Link className="btn-primary" href="/login">Sign in to browse jobs</Link>:!["student","tutor"].includes(user.role)?<p>Use a verified personal account to browse and apply.</p>:<>
 <nav className={row}>{Object.entries({all:"Discover",campus:"Campus jobs",placements:"Internships & co-op",saved:"Saved",alerts:"Job alerts",applications:"My applications",interviews:"Interviews",profile:"Career profile",reports:"My reports"}).map(([k,label])=>
 <button key={k} className={tab===k?"btn-primary":"btn-secondary"} aria-pressed={tab===k} onClick={()=>chooseTab(k)}>{label}</button>)}</nav>
 {tab==="reports"?<Reports key={user.id??user.userId}/>:tab==="alerts"?<Alerts key={user.id??user.userId}/>:tab==="profile"?<Profile key={user.id??user.userId}/>:<Board key={(user.id??user.userId)+tab} tab={tab}/>}</>}
 </main>;
}
function Candidate({x,job,run,mode,teamId,showThread=false}){
 const [expanded,toggle]=useState(false);
 const [state,choose]=useState(""),p=x.details;
 const base={id:x.id,job,revision:x.revision,...(teamId?{teamId}:{})};
 return <article className={card}>
 <h3 className={heading}>{p.name} · {x.stage}</h3><p>{p.email}</p><p>{p.headline}</p>
 <p>Skills · {p.skills}</p><p>{p.experience}</p><p className="whitespace-pre-wrap">{p.letter}</p>
 <div className={row}><External href={p.portfolio}>Portfolio</External><External href={p.certificate}>Certificate</External>
 {x.has_samples&&<Action aria-expanded={expanded} onClick={()=>toggle(!expanded)}>{expanded?"Hide":"View"} work samples</Action>}
 {expanded&&x.has_samples&&<ReviewSamples mode={mode} id={x.id} teamId={teamId}/>}
 {x.attached&&<Action onClick={()=>run({...base,op:"resume"},"",r=>download(r.file,"resume.pdf"))}>Download résumé</Action>}</div>
 {x.note&&<p>Shared note · {x.note}</p>}
 {!teamId&&<Conversation x={x} mode={mode} initiallyOpen={showThread}/>}
 {teamId&&x.stage==="submitted"&&<Action onClick={()=>window.confirm("Shortlist this candidate and notify them?")&&run({...base,op:"decision",state:"shortlisted",note:"",url:""},"Candidate shortlisted.")}>Shortlist candidate</Action>}
 {!teamId&&!terminal(x.stage)&&<form className={stack} onSubmit={e=>{
  e.preventDefault();const f=fields(e);
  if(window.confirm("Send this decision and note to the applicant?"))run({...base,op:"decision",state,note:f.note,url:f.url||""},"Decision recorded.");
 }}>
 <label className="block font-bold">Review<select required className={field} value={state} onChange={e=>choose(e.target.value)}>
 <option value="">Choose next step</option>{x.stage!=="shortlisted"&&<option value="shortlisted">Shortlist</option>}
 <option value="interview">Use an existing Meetings link</option><option value="hired">Mark hired</option><option value="declined">Decline</option></select></label>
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
const stages=[["submitted","Submitted"],["shortlisted","Shortlisted"],["interview","Interview"],["hired","Hired"],["declined","Declined"],["withdrawn","Withdrawn"]];
function Breakdown({counts}){
 return <div className="space-y-2">
 <p className="font-bold">{counts.total} applications · {counts.total?(100*counts.hired/counts.total).toFixed(1)+"% hired":"No hire rate yet"}</p>
 {stages.map(([k,label])=><div className="flex items-center gap-3 text-sm" key={k}>
 <span className="w-24">{label}</span><div aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded bg-slate-100">
 <div className={k==="hired"?"h-full bg-emerald-600":"h-full bg-[#26469b]"} style={{width:(counts.total?100*counts[k]/counts.total:0)+"%"}}/></div>
 <strong>{counts[k]}</strong></div>)}</div>;
}
function Analytics({mode}){
 const [page,go]=useState(0);
 const {data,feedback}=usePanel(mode,{op:"analytics",page});
 return <section className={stack}><div className={row}><h2 className={heading}>Recruitment analytics</h2></div>
 <p>Each application counts once at its current stage. The hire rate includes withdrawals in the total. Closed postings count toward all-time results. Removed postings are excluded.</p>
 {feedback}{data&&<><div className={card}><h3 className={heading}>{data.summary.active} open · {data.summary.postings} total postings</h3>
 <Breakdown counts={data.summary}/></div>
 {data.items.map(x=><article key={x.id} className={card}><h3 className="font-bold">{x.title} · {x.open?"Open":"Closed"}</h3><p>Posted {when(x.created)}</p><Breakdown counts={x}/></article>)}
 <Pager page={page} more={data.more} go={go}/></>}</section>;
}
export function Recruiter({mode,publicCompany=false}){
 const [network,show]=useState(false);
 return <div className={stack}><div className={row}><Action onClick={()=>show(false)}>Recruitment</Action><Action onClick={()=>show("analytics")}>Analytics</Action><Action onClick={()=>show(true)}>{mode==="school"?"Employer partnerships":"School partnerships"}</Action></div>
 {network==="analytics"?<Analytics mode={mode}/>:network?<Network mode={mode}/>:<Postings mode={mode} publicCompany={publicCompany}/>}</div>;
}
function Postings({mode,publicCompany}){
 const [job,open]=useState(null),[page,go]=useState(0);
 const {data,feedback,run,busy}=usePanel(mode,job?{op:"candidates",job:job.id,page}:{op:"jobs",page});
 return <fieldset disabled={busy} className={stack}><h2 className={heading}>Jobs &amp; recruitment</h2>
 {job?<div className={row}><Action onClick={()=>{open(null);go(0);}}>← All postings</Action><strong>{job.info.title}</strong></div>:
 <details className={card}><summary className="cursor-pointer font-bold text-[#26469b]">+ Post an opportunity</summary>
 <p>{mode==="school"?"Visible to verified students of your connected campus.":"Visible to verified TuLinkUp students."} You can edit open postings.</p>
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
 {data?.items.map(x=>job?<Candidate key={x.id+x.revision} x={x} job={job.id} run={run} mode={mode}/>:<article key={x.id} className={card}>
 <h3 className={heading}>{x.info.title}</h3><p>{x.closed?"Closed":"Open"} · {when(x.deadline)} · {x.info.type}</p>
 {Number(x.unread)>0&&<p className="font-semibold text-[#26469b]">{x.unread} applications with unread messages</p>}
 <p>{x.total} applications · {x.shortlisted} shortlisted · {x.interviews} interviewing · {x.hired} hired</p>
 {!x.closed&&<EditPosting key={x.revision} job={x} mode={mode} run={run}/>}
 {!x.closed&&mode==="employer"&&(publicCompany?<div className={stack}>
  <p>{x.shared?"Public on the web":"Visible to verified TuLinkUp students only"}</p>
  {x.shared&&<><Link href={jobPath(x.id)} className="font-semibold text-[#26469b]">View public job page →</Link><ShareJob id={x.id} title={x.info.title}/></>}
  <Action onClick={()=>{
   if(!window.confirm(x.shared?"Remove this job from the public web? Verified students will still see it.":"Make this entire posting public, including compensation and location? Anyone with the link can view it. Check for private details first."))return;
   run({op:"shareJob",id:x.id,revision:x.revision,visible:!x.shared},x.shared?"Public sharing disabled.":"Public link ready.");
  }}>{x.shared?"Turn off public sharing":"Enable public sharing"}</Action>
 </div>:<Link className="font-semibold text-[#26469b]" href="/dashboard/employer#company">Publish your company profile to share jobs publicly</Link>)}
 <div className={row}>{x.moderated?<strong>Removed by TuLinkUp</strong>:<Action onClick={()=>{open(x);go(0);}}>Review applicants</Action>}
 {!x.closed&&<Action onClick={()=>window.confirm("Close this posting to new applications?")&&run({op:"close",job:x.id},"Posting closed.")}>Close posting</Action>}</div></article>)}
 <Pager page={page} more={data?.more} go={go}/></fieldset>;
}
function CompanyForm({data,run}){
 const pending=data.state==="pending";
 const domain=data.email.split("@")[1];
 return <details className={card} open={data.state!=="pending"}>
  <summary className="cursor-pointer font-bold text-[#173472]">{pending?"Review company details":"Complete company verification"}</summary>
  <form className={stack} onSubmit={e=>{
   e.preventDefault();const f=fields(e);
   run({...f,op:"register",revision:data.revision,consent:f.consent==="on"},"Company details submitted for review.");
  }}>
   <p>We check your company and authority to hire before enabling publication. Use a website matching your work email domain.</p>
   <Field name="name" label="Company name" value={data.profile?.name} minLength={2} maxLength={120}/>
   <Field name="website" label="Company website" type="url" value={data.profile?.website||"https://"+domain} maxLength={500}/>
   <div className="grid gap-4 sm:grid-cols-2">
    <Field name="representative" label="Your name" value={data.profile?.representative} minLength={2} maxLength={100}/>
    <Field name="role" label="Your job title" value={data.profile?.role} maxLength={80}/>
   </div>
   <Field name="about" label="Company overview for applicants (optional)" area optional maxLength={800} value={data.profile?.about}/>
   <label className="block"><input type="checkbox" name="consent" required/> I am authorized to recruit for this company and will use applicant information only for recruitment.</label>
   <button className="btn-primary">{pending?"Update details for review":"Submit for approval"}</button>
  </form>
 </details>;
}

function DraftPreview({info,company,deadline}){
 return <article className="space-y-2 whitespace-pre-wrap rounded-xl border bg-white p-4 text-slate-800">
  <p className="text-sm font-bold text-[#26469b]">Private preview · {company||"Your company"}</p>
  <h3 className={heading}>{info.title||"Job title"}</h3>
  <p>{info.type} · {info.location||"Location pending"} · {info.arrangement}</p>
  <p>{info.pay||"Compensation pending"}</p>
  <p>{deadline?"Closes "+when(deadline):"Deadline pending"}</p>
  <p>{info.description||"Add a description to help students understand the role."}</p>
 </article>;
}

function DraftEditor({draft,company,save,cancel}){
 const [preview,show]=useState(null);
 return <form className={card} onChange={()=>show(null)} onSubmit={e=>{
  e.preventDefault();
  const values=fields(e),date=values.deadline;
  save({...values,deadline:date?new Date(date).toISOString():null});
 }}>
  <h3 className={heading}>{draft.revision?"Edit draft":"New job draft"}</h3>
  <p>Only the title is needed to save. Dates are shown in your local time zone.</p>
  <Field name="title" label="Job title" minLength={3} maxLength={110} value={draft.info?.title}/>
  <div className="grid gap-4 sm:grid-cols-2">
   <Field name="type" label="Opportunity type" value={draft.info?.type} choices={["Full-time","Part-time","Internship","Co-op","Contract"]}/>
   <Field name="arrangement" label="Work setting" value={draft.info?.arrangement} choices={["On-site","Remote","Hybrid"]}/>
   <Field name="location" label="Location and eligibility" value={draft.info?.location} optional maxLength={100}/>
   <Field name="pay" label="Compensation including currency" value={draft.info?.pay} optional maxLength={120}/>
  </div>
  <Field name="description" label="Description and requirements" area rows={6} optional maxLength={3500} value={draft.info?.description}/>
  <Field name="deadline" label="Application deadline" type="datetime-local" optional value={draft.deadline?localInput(new Date(draft.deadline)):""}/>
  {preview&&<DraftPreview info={preview} company={company} deadline={preview.deadline}/>}
  <div className={row}>
   <button className="btn-primary">Save draft</button>
   <Action onClick={e=>show(Object.fromEntries(new FormData(e.currentTarget.form)))}>Preview</Action>
   <Action onClick={()=>window.confirm("Discard unsaved changes?")&&cancel()}>Cancel</Action>
  </div>
 </form>;
}

function EmployerWorkspace({data:account,create=false}){
 const [page,go]=useState(0),[editor,edit]=useState(create?{}:null);
 const {data,feedback,busy,run}=usePanel("employer",{op:"drafts",page});
 const approved=account.state==="approved";
 const company=account.profile?.name;
 const status={
  new:["Your employer dashboard is ready","Start a private job draft now. Complete company verification when you’re ready to publish."],
  pending:["Your company is under review","Keep preparing jobs while we review your details. Once approved, you choose which drafts to publish."],
  declined:["Your company needs another review","Your drafts are private. Check the review message and update your company details."],
  approved:["Your company is approved","Review each saved draft before publishing it to verified students."]
 }[account.state];
 if(!status)return <p>Recruitment access is suspended.</p>;
 return <div className={stack}>
  <section className="space-y-2 rounded-xl border border-blue-100 bg-blue-50 p-5">
   <p className="text-sm font-semibold text-[#26469b]">Email verified{company?" · "+company:""}</p>
   <h2 className={heading}>{status[0]}</h2><p>{status[1]}</p>
   {!approved&&<p className="text-sm">Publishing and applicant access unlock after company approval.</p>}
  </section>
  <fieldset disabled={busy} className={stack}>
   <div className="flex flex-wrap items-center justify-between gap-3">
    <h2 className={heading}>Private job drafts</h2>
    {!editor&&<Action className="btn-primary" onClick={()=>edit({id:crypto.randomUUID()})}>+ Create job draft</Action>}
   </div>
   {feedback}
   {editor?<DraftEditor key={editor.id} draft={editor} company={company} cancel={()=>edit(null)} save={values=>{
    const op=editor.revision?{op:"editDraft",revision:editor.revision}:{op:"createDraft"};
    run({...values,...op,id:editor.id||crypto.randomUUID()},"Draft saved privately.",()=>{edit(null);go(0);});
   }}/>:<>
    {data?.items.length===0&&<p className={card}>No drafts here yet. Start with a job title and add the details later.</p>}
    {data?.items.map(x=>{
     const id={id:x.id,revision:x.revision};
     const missing=draftRequirements(x);
     return <article key={x.id} className={card}>
      <h3 className={heading}>{x.info.title}</h3>
      <p>{x.info.type} · {x.info.arrangement} · Saved {when(x.changed)}</p>
      <details><summary className="cursor-pointer font-semibold">Preview job</summary><DraftPreview info={x.info} company={company} deadline={x.deadline}/></details>
      {missing.length>0&&<p className="text-sm text-slate-600">Before publishing, add {missing.join(", ")}.</p>}
      <div className={row}>
       <Action onClick={()=>edit(x)}>Edit draft</Action>
       {approved&&<button className="btn-primary" disabled={!!missing.length} onClick={()=>window.confirm("Publish this saved job to verified students?")&&run({...id,op:"publishDraft"},"Job published. Open My jobs to manage it.",()=>go(0))}>Publish job</button>}
       <Action onClick={()=>window.confirm("Permanently delete this private draft?")&&run({...id,op:"deleteDraft"},"Draft deleted.",()=>go(0))}>Delete</Action>
      </div>
     </article>;
    })}
    <Pager page={page} more={data?.more} go={go}/>
   </>}
  </fieldset>

 </div>;
}

function Report({id,message=""}){
 const [status,say]=useState(""),[busy,set]=useState(false),[sent,finish]=useState(false);
 return <details className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
  <summary className="cursor-pointer font-semibold text-[#26469b]">Report this {message?"message":"posting"}</summary>
  {!sent&&<form className="mt-3 space-y-3" onSubmit={async e=>{
   e.preventDefault();if(busy)return;
   const f=fields(e);set(true);say("");
   try{await api("student",{op:"reportJob",id,message,...f});finish(true);say("Report received. Follow its status under My reports.");}
   catch(err){say(err.status===409?"You already have an open report for this item.":err.status===429?"Reporting limit reached. Try again later.":errorText(err));}
   finally{set(false);}
  }}>
   <p>TuLinkUp moderators will receive the posting{message?" and this message":""}. The hiring team cannot see your report. Leave out contact information and payment details.</p>
   <Field name="category" label="Reason" choices={["Payment request","Impersonation","Misleading listing","Harassment","Personal data request","Other"]}/>
   <Field name="description" area rows={3} label="What happened?" minLength={10} maxLength={1000}/>
   <button disabled={busy} className="btn-secondary">{busy?"Sending…":"Submit report"}</button>
  </form>}
  <p role="status">{status}</p>
 </details>;
}
function Reports({admin=false}){
 const [page,go]=useState(0),[filter,choose]=useState("pending");
 const {data,feedback,run,busy}=usePanel(admin?"admin":"student",admin?{op:"reports",page,filter}:{op:"myReports",page});
 return <fieldset className={stack} disabled={busy}>
  <h2 className={heading}>{admin?"Recruitment safety reports":"My reports"}</h2>
  {admin&&<div className={row}>{["pending","history"].map(k=><Action key={k} aria-pressed={k===filter} onClick={()=>{choose(k);go(0);}}>{k==="pending"?"Open reports":"Review history"}</Action>)}</div>}
  {feedback}
  {data?.items.length===0&&<p>No reports here.</p>}
  {data?.items.map(x=><article key={x.id+x.status} className={card}>
   <h3 className="font-bold">{x.org} · {admin?x.evidence.posting.title:x.title}</h3>
   <p>{when(x.created)} · {x.category} · {x.status}</p>
   {admin&&<>
    <p className="whitespace-pre-wrap">{x.description}</p>
    {x.evidence.message&&<blockquote className="whitespace-pre-wrap border-l-4 border-yellow-400 p-3">Reported message · {x.evidence.message}</blockquote>}
    <details><summary>Posting at report time</summary>
     <p>{x.evidence.posting.location} · {x.evidence.posting.pay} · {x.evidence.posting.type}</p>
     <p className="whitespace-pre-wrap">{x.evidence.posting.description}</p>
    </details>
    <p>Current posting · {x.current_title} · {x.campus?"Campus":"Employer"} {x.moderated?"· Removed":""}</p>
    {x.note&&<p>Internal note · {x.note} · {when(x.reviewed)}</p>}
    {filter==="pending"&&<form className={stack} onSubmit={e=>{
     e.preventDefault();const f=fields(e);
     if(f.state==="removed"&&!window.confirm("Remove this posting, block recruitment access for this job and cancel its interviews? This cannot be undone here."))return;
     run({op:"moderate",id:x.id,revision:x.revision,jobRevision:x.job_revision,...f},"Review recorded.");
    }}>
     <label className="block font-bold">Decision<select className={field} required name="state" defaultValue="">
      <option value="">Choose action</option>{x.status==="open"&&<option value="reviewing">Start review</option>}
      <option value="dismissed">Dismiss report</option><option value="removed">{x.moderated?"Confirm already removed":"Remove posting"}</option>
     </select></label>
     <Field name="note" label="Internal review note" area minLength={5} maxLength={500}/>
     <button className="btn-primary">Save decision</button>
    </form>}
   </>}
  </article>)}
  <Pager page={page} more={data?.more} go={go}/>
 </fieldset>;
}
function EmployerSecurity({hasPassword,accountRun}){
 const {data,feedback,busy,run}=usePanel("employer",{op:"security"});
 const [seed,setSeed]=useState(""),[backup,store]=useState("");
 const labels={login_password:"Password sign-in",login_link:"Email link sign-in",password_changed:"Password changed",revoked_access:"Access revoked",employer_recovered:"Recovery code used",employer_secured:"Two-step verification enabled"};
 return <details className={card} open>
  <summary className="cursor-pointer font-semibold">Account security · {data?(data.enabled?"Two-step verification on":"Two-step verification off"):"Checking…"}</summary>
  {feedback}
  {backup&&<div className="rounded-xl bg-amber-50 p-4">
   <p>Save this one-time recovery code somewhere private now. Using it at sign-in turns off two-step verification so you can set up a replacement device.</p>
   <code className="block select-all break-all p-2">{backup}</code><Action onClick={()=>store("")}>I saved my recovery code</Action>
  </div>}
  {data&&!data.enabled&&(!hasPassword?<p>Set a password first to enable an authenticator.</p>:!seed?
   <form className={stack} onSubmit={e=>{
    e.preventDefault();const f=fields(e);e.currentTarget.reset();
    run({op:"beginSetup",password:f.password},"Enter the setup key in your authenticator app.",r=>setSeed(r.setupKey));
   }}>
    <p>Add a code from an authenticator app to password sign-in, email links and password resets.</p>
    <Field label="Current password" name="password" type="password" autoComplete="current-password" minLength={15} maxLength={128}/>
    <button className="btn-primary" disabled={busy}>Set up two-step verification</button>
   </form>:<form className={stack} onSubmit={e=>{
    e.preventDefault();const f=fields(e);e.currentTarget.reset();
    run({op:"confirmSetup",code:f.code},"Two-step verification enabled.",r=>{setSeed("");store(r.recovery);});
   }}>
    <p>Choose manual entry with a time-based code in your authenticator. Keep the key private. Setup expires in 10 minutes.</p>
    <code className="block select-all break-all">{seed}</code>
    <Field label="Six-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}/>
    <button disabled={busy} className="btn-primary">Verify and enable</button> <Action onClick={()=>setSeed("")}>Cancel</Action>
   </form>)}
  <h3 className="font-bold">Recent security activity</h3>
  {data?.events.map((x,i)=><p key={i}>{labels[x.kind]} · {when(x.occurred)}</p>)}
  <Action onClick={()=>window.confirm("Sign out and invalidate all outstanding employer sign-in links?")&&accountRun({op:"revokeAccess"},"Access revoked.")}>Sign out and revoke links</Action>
 </details>;
}
function EmployerAccess({link,run,finish,register,feedback,busy}){
 const [choice,select]=useState(register?"register":"password"),[warning,warn]=useState("");
 const [factor,code]=useState("");
 const byEmail=choice!=="password"&&!link;
 const titles={password:"Employer sign-in",register:"Create an employer account",reset:"Reset your password",email:"Sign in by email"};
 const factorField=!byEmail&&<label className="block font-semibold">Authenticator or recovery code (if enabled)
    <input autoComplete="one-time-code" className="form-input mt-2 block font-normal" maxLength={32} value={factor} onChange={e=>code(e.target.value.trim().toLowerCase())}/>
    <span className="mt-2 block text-sm font-normal text-[#566680]">Using your recovery code disables two-step verification. Set it up again after signing in.</span>
   </label>;
 return <AuthCard message={link ? "verify" : choice === "register" ? "employerSignup" : choice === "reset" ? "recovery" : "employerLogin"} title={link?"Confirm your work email":titles[choice]}
   description={link?null:choice==="password"?"Log in to manage your jobs and applicants.":"Verify your work email to continue."}>
  <fieldset disabled={busy} className="min-w-0 space-y-5">
  {link&&<>
   {factorField}
   <p>Continue with this one-time link, or set a password now to sign in faster next time.</p>
   <Action onClick={()=>run({op:"exchange",token:link,factor},"Signed in.",finish)}>Continue with email link</Action>
   <h3 className="font-bold">Set or reset your password</h3>
   <p>This replaces any existing employer password and signs out other devices.</p>
  </>}
  {byEmail&&<p>Open the private link in your work inbox within 10 minutes. {choice==="email"?"Choose Continue with email link.":"Choose Set or reset your password."}</p>}
  <form key={choice} className={stack} onSubmit={e=>{
   e.preventDefault();warn("");
   const {email,password,confirm}=fields(e);
   if(byEmail){run({op:"request",email},"Check your inbox for a private link. Wait a minute before requesting another.");return;}
   if(link&&password!==confirm){warn("Passwords do not match.");return;}
   if(password.trim().length<15){warn("Use at least 15 characters excluding spaces at the ends.");return;}
   run(link?{op:"setPassword",token:link,email,password,factor}:{op:"password",email,password,factor},link?"Password saved. You are signed in.":"Signed in.",finish);
  }}>
   <Field className="form-input mt-2 block font-normal" name="email" label="Work email" type="email" autoComplete="username" maxLength={254}/>
   {!byEmail&&<Field className="form-input mt-2 block font-normal" name="password" label={link?"New password":"Password"} type="password" minLength={15} maxLength={128} autoComplete={link?"new-password":"current-password"}/>}
   {link&&<><p>Use 15 to 128 characters. A long, unique passphrase works well.</p>
    <Field className="form-input mt-2 block font-normal" name="confirm" label="Confirm new password" type="password" minLength={15} maxLength={128} autoComplete="new-password"/></>}
   {!link&&factorField}
   {warning&&<p role="alert">{warning}</p>}
   <button className="btn-primary w-full">{link?"Save password and sign in":byEmail?"Email me a secure link":"Sign in"}</button>
  </form>
  {link?<Link href="/employers" onClick={finish}>Request another link</Link>:<div className="grid gap-3 border-t border-[#e2e7ef] pt-5 text-center font-bold text-[#26469b]">
   {Object.entries({password:"Sign in with password",register:"Create account",reset:"Forgot password?",email:"Email me a sign-in link"}).map(([value,label])=>choice!==value&&
    <button type="button" key={value} onClick={()=>{warn("");select(value);}}>{label}</button>)}
  </div>}
  {feedback}
  </fieldset>
 </AuthCard>;
}

export function Employer({register=false}){
 const [link,show]=useState(null);
 const {data,feedback,run,busy,error,message}=usePanel("employer",{op:"account"});
 useEffect(()=>{
  const token=new URLSearchParams(window.location.hash.slice(1)).get("login");
  if(token){
   const timer=setTimeout(()=>{show(token);window.history.replaceState(null,"","/employers");},0);
   return ()=>clearTimeout(timer);
  }
 },[]);
 useEffect(()=>{
  if(data&&!link&&!new URLSearchParams(window.location.hash.slice(1)).has("login"))window.location.replace("/dashboard/employer");
 },[data,link]);
 if(link||(!data&&error))return <EmployerAccess key={link?"link":"entry"} link={link} register={register} busy={busy} feedback={error&&![401,403].includes(error.status)?feedback:<p role="status">{busy?"Please wait…":message}</p>} run={run} finish={()=>show(null)}/>;
 return <AuthCard message={register ? "employerSignup" : "employerLogin"} title="Employer portal">
  {data?<Link className="btn-primary w-full" href="/dashboard/employer">Open employer dashboard</Link>:feedback}
 </AuthCard>;
}

export {api,usePanel,Action,Pager,Field,EmployerWorkspace,CompanyForm,BrandManager,Postings,Network,Analytics,Candidate,EmployerSecurity};

export function EmployerReview(){
 const [page,go]=useState(0),[selected,selectEmployer]=useState(null);
 const {data,feedback,run,busy}=usePanel("admin",{op:"employers",page});
 return <fieldset disabled={busy} className={stack}>
 <h1 className={heading}>Recruitment safety</h1>
 <Reports admin/>
 <div id="employer-support"><AdminEmployerSupport request={api} selected={selected} onSelect={selectEmployer}/></div>
 <h2 className={heading}>Employer approvals</h2>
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
 <Field name="note" label="Official review message sent to the employer" area minLength={3} maxLength={500}/>
 <Action onClick={()=>{selectEmployer(x.id);document.getElementById("employer-support")?.scrollIntoView({behavior:"smooth"});}}>Open support conversation</Action>
 <button className="btn-primary">Save review</button></form>)}
 <Pager page={page} more={data?.more} go={go}/></fieldset>;
}

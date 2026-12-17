"use client";
import {CampusConnection} from "./InstitutionCampus";
import {useState} from "react";
import Image from "next/image";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";

const field="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-3 font-normal text-slate-900";
const date=s=>new Date(s).toLocaleString();
function problem(e){
 return ({400:"Check your details and image format.",401:"Sign in again.",403:"Check your administrator session and site permissions.",
 404:"This invitation or application is unavailable. Request a new invitation if the link expired.",
 409:"Refresh and check the profile state. Activation requires a recent DNS check and an available domain.",
 429:"Wait at least one minute before resending. Each institution can send 12 invitations per hour."})[e.status]||"Unable to confirm the result. Refresh before trying again.";
}
function Domain({info}){
 return <div className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
  <h3 className="font-bold">Verify {info.domain}</h3>
  <p>Ask your DNS administrator to publish this TXT record. Share only the record below. Keep your invitation link private.</p>
  <dl className="space-y-1 break-all"><dt className="font-bold">Record name</dt><dd><code>_tulinkup.{info.domain}</code></dd>
   <dt className="font-bold">TXT value</dt><dd><code>tulinkup-verification={info.challenge}</code></dd></dl>
  <p>Some DNS providers add the domain automatically. In that case, enter only _tulinkup as the name.</p>
  {info.verified&&<p className="font-bold text-emerald-800">Last verified {date(info.verified)}</p>}
 </div>;
}
async function readLogo(file){
 if(!file?.size)return null;
 if(file.size>262144||!["image/png","image/jpeg","image/webp"].includes(file.type))throw Object.assign(new Error(),{status:400});
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(new Error());
  reader.readAsDataURL(file);
 });
}
export function Onboarding(){
 const [info,setInfo]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[done,setDone]=useState(false);
 async function submit(event){
  event.preventDefault();if(busy)return;
  setBusy(true);setError("");
  try{
   const token=new URLSearchParams(window.location.hash.slice(1)).get("token");
   if(!token||!(/^[a-f0-9]{64}$/.test(token)))throw Object.assign(new Error(),{status:404});
   if(!info){setInfo({...await partnershipRequest("onboard",{op:"preview",token}),token});return;}
   if(token!==info.token)throw Object.assign(new Error(),{status:404});
   const form=new FormData(event.currentTarget);
   const profile=info.primary?{name:form.get("name"),summary:form.get("summary"),color:form.get("color"),logo:await readLogo(form.get("logo"))}:{};
   await partnershipRequest("onboard",{op:"accept",token,authorized:form.has("authorized"),...profile});
   window.history.replaceState(null,"",window.location.pathname);setDone(true);
  }catch(e){setError(problem(e));}finally{setBusy(false);}
 }
 return <section className="mx-auto my-10 max-w-2xl px-4 text-[#173472]">
  <header className="rounded-t-2xl border-b-4 border-[#f3c729] bg-[#173472] p-7 text-white">
   <p className="text-sm font-semibold text-yellow-300">TuLinkUp for institutions</p>
   <h1 className="mt-2 text-3xl font-extrabold">{done?"Thank you":info?.primary?"Set up your institution":"Institution invitation"}</h1>
  </header>
  <div className="rounded-b-2xl border border-slate-200 bg-white p-6">
   {done?<><p role="status">{info.primary?"Your profile is ready for review. TuLinkUp will check your domain and confirm activation separately.":"You have accepted your institution administrator assignment."}</p>{!info.primary&&<Link href="/institutions/dashboard" className="btn-primary mt-4 inline-flex">Institution administrator sign-in</Link>}</>:
    <form onSubmit={submit}><fieldset disabled={busy} className="min-w-0 space-y-5">
     {!info?<p>Review the institution and your assignment before accepting. Only continue if you expected this invitation.</p>:<>
      <p className="break-words font-bold">{info.name} · {info.domain}</p>
      {info.primary&&<>
       <label className="block font-bold">Official institution name<input name="name" defaultValue={info.name} className={field} minLength={2} maxLength={180} required/></label>
       <label className="block font-bold">About the institution<textarea name="summary" className={field} rows={4} minLength={10} maxLength={1200} required/></label>
       <label className="block font-bold">Brand colour<input type="color" name="color" defaultValue="#173472" className="ml-3 align-middle"/></label>
       <label className="block font-bold">Logo (optional)<input type="file" name="logo" className={field} accept="image/png,image/jpeg,image/webp"/></label>
       <p className="text-sm">PNG, JPEG or WebP up to 256 KiB and 4 megapixels.</p>
       <Domain info={info}/>
      </>}
      <label className="flex items-start gap-3"><input type="checkbox" name="authorized" required className="mt-1"/>I am the intended recipient and am authorized to administer this institution on TuLinkUp.</label>
     </>}
     {error&&<p role="alert" className="text-red-800">{error}</p>}
     <button className="btn-primary">{busy?"Please wait…":!info?"Review invitation":info.primary?"Submit profile and accept":"Accept assignment"}</button>
    </fieldset></form>}
  </div>
 </section>;
}

export default function InstitutionSetup({application}){
 const [info,setInfo]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [reason,setReason]=useState(""),[email,setEmail]=useState("");
 async function act(op,fields={}){
  if(busy)return;
  if(["activate","suspend","deactivate","revoke","return"].includes(op)&&!window.confirm(({return:"Clear the submitted profile and require a new invitation? The DNS record is retained.",activate:"Activate this institution and its accepted administrators?",suspend:"Pause access and invalidate pending staff invitations?",deactivate:"Permanently close this partnership and revoke all assignments?",revoke:"Revoke this administrator assignment?"})[op]))return;
  setBusy(true);setError("");setNotice("");
  const load=()=>partnershipRequest("setup",{op:"get",application,version:0});
  try{
   if(op!=="get"){
    const result=await partnershipRequest("setup",{op,application,version:info.version,...fields});
    if(result.sent===false)setError("Delivery could not be confirmed. Check the provider log and resend after one minute.");
    else if(result.matched===false)setError("No matching TXT record yet. Check the name and value, then allow time for DNS updates.");
    else setNotice(result.sent?"Invitation accepted by the email provider. Earlier links for this address have expired.":op==="verify"?"Domain verified.":"Changes saved.");
    setReason("");setEmail("");
   }
   setInfo(await load());
  }catch(e){setError(problem(e));}finally{setBusy(false);}
 }
 const status=info?.status;
 return <fieldset disabled={busy} className="min-w-0 space-y-4 border-t border-slate-200 pt-4">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="text-lg font-bold">Institution onboarding</h3>
   <button className="btn-secondary" onClick={()=>act("get")}>{busy?"Please wait…":info?"Refresh onboarding":"Manage onboarding"}</button>
  </div>
  {error&&<p role="alert" className="text-red-800">{error}</p>}
  {notice&&<p role="status" className="text-emerald-800">{notice}</p>}
  {info&&<>
   <p className="font-semibold">{info.domain} · <span className="capitalize">{status}</span></p>
   {["new","invited"].includes(status)&&<div className="space-y-2">
    <p>Invite the verified applicant as primary administrator. The link expires in 48 hours.</p>
    <button className="btn-primary" onClick={()=>act("invite")}>{status==="new"?"Send onboarding invitation":"Replace invitation"}</button>
   </div>}
   {info.name&&<div className="space-y-2 rounded-xl border border-t-4 p-4" style={{borderTopColor:info.color}}>
    {info.logo&&<Image src={info.logo} width={96} height={96} className="h-20 w-24 object-contain" unoptimized alt="Institution logo"/>}
    <h4 className="break-words text-xl font-bold">{info.name}</h4><p className="whitespace-pre-wrap break-words">{info.summary}</p>
   </div>}
   {["invited","review","suspended"].includes(status)&&<>
    <Domain info={info}/><button className="btn-secondary" onClick={()=>act("verify")}>Check DNS record</button>
   </>}
   {status==="active"&&<CampusConnection application={application}/>}
   {info.staff.map(s=><div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-sm">
    <div className="break-all"><strong>{s.email}</strong><p>{s.primary?"Primary administrator":"Administrator"} · {s.revoked?"Revoked":s.accepted?s.active?"Active":"Accepted · access paused":"Invitation expires "+date(s.expires)}</p></div>
    {!s.primary&&!s.revoked&&<>
     {!s.accepted&&status==="active"&&<button className="btn-secondary" onClick={()=>act("staff",{email:s.email})}>Resend</button>}
     <button className="btn-secondary" onClick={()=>act("revoke",{staffId:s.id})}>Revoke</button>
    </>}
   </div>)}
   {status==="active"&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();act("staff",{email});}}>
    <label className="block font-bold">Additional administrator at {info.domain}<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254} className={field}/></label>
    <button className="btn-secondary">Invite administrator</button>
   </form>}
   {info.challenge&&status!=="deactivated"&&<div className="space-y-3">
    {["review","suspended"].includes(status)&&<p>Check the domain within seven days of activation and again after any suspension. Confirm the representative’s authority and agreement independently before activating.</p>}
    <label className="block font-bold">Private decision note<textarea className={field} value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} rows={2}/></label>
    <div className="flex flex-wrap gap-2">
     {["review","suspended"].includes(status)&&<button disabled={!info.verified||reason.trim().length<3} className="btn-primary" onClick={()=>act("activate",{reason})}>{status==="review"?"Activate partnership":"Reactivate"}</button>}
     {status==="review"&&<button disabled={reason.trim().length<3} className="btn-secondary" onClick={()=>act("return",{reason})}>Reset profile for corrections</button>}
     {status==="active"&&<button disabled={reason.trim().length<3} className="btn-secondary" onClick={()=>act("suspend",{reason})}>Suspend</button>}
     <button disabled={reason.trim().length<3} className="btn-secondary text-red-800" onClick={()=>act("deactivate",{reason})}>Deactivate permanently</button>
    </div>
   </div>}
   <details><summary className="cursor-pointer font-bold">Recent activity</summary>
    {info.events.map((e,i)=><p className="mt-2 break-words text-sm" key={e.created_at+i}>{date(e.created_at)} · {e.operation} · {e.actor_id?"Admin #"+e.actor_id:"Invited representative"} {e.reason}</p>)}
   </details>
  </>}
 </fieldset>;
}

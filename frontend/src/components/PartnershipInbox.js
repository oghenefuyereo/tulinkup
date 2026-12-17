"use client";
import InstitutionSetup from "./InstitutionSetup";
import Link from "next/link";
import {useEffect,useState} from "react";
import {partnershipRequest} from "@/lib/partnershipRequest";

function Application({item,done}){
 const d=item.details;
 const [note,setNote]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function decide(outcome){
  if(!note.trim()||busy||!window.confirm((outcome==="approved"?"Approve for onboarding":"Decline")+" and email the representative?"))return;
  setBusy(true);setError("");
  try{
   await partnershipRequest("review",{action:"decide",id:item.id,outcome,note});
   done("Decision saved. The applicant email is queued.");
  }catch(e){setError(e.status===409?"Already reviewed. Refresh the list.":"Unable to save. Check your admin session and try again.");}
  finally{setBusy(false);}
 }
 return <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-[#173472]">
  <header className="flex flex-wrap items-center justify-between gap-3">
   <h2 className="break-all text-xl font-bold">{d.institution}</h2>
   {d.demo&&<span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Demo requested</span>}
  </header>
  <p>{d.type} · {d.country} · {d.size} students</p>
  <dl className="grid gap-3 text-sm sm:grid-cols-2">
   {[["Representative",d.representative+" · "+d.role],["Verified email",item.email],["Website",d.website],["Phone",d.phone||"Not provided"],["Interested in",d.services.join(", ")],["Verified",new Date(item.verified_at).toLocaleString()]].map(([label,value])=>
    <div key={label}><dt className="font-bold">{label}</dt><dd className="break-words text-slate-700">{value}</dd></div>)}
  </dl>
  {d.message&&<p className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3 text-sm">{d.message}</p>}
  {item.mail_failed&&<p className="text-sm text-red-800">Email delivery failed. Check the provider log and follow up manually.</p>}
  {item.state==="pending"?<>
    <p className="text-sm text-slate-600">Confirm the representative’s authority independently. Approval starts onboarding and leaves institutional permissions and sponsored tutoring disabled.</p>
    <label className="block text-sm font-bold">Private review note<textarea value={note} disabled={busy} onChange={e=>setNote(e.target.value)} maxLength={1000} rows={3} className="mt-2 block w-full rounded-xl border border-slate-300 p-3 font-normal"/></label>
    <div className="flex flex-wrap gap-2"><button disabled={busy||!note.trim()} onClick={()=>decide("approved")} className="btn-primary">Approve for onboarding</button>
      <button disabled={busy||!note.trim()} onClick={()=>decide("declined")} className="btn-secondary">Decline</button></div>
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  </>:<div className="rounded-xl bg-blue-50 p-4 text-sm"><strong>Reviewer #{item.reviewer} · {new Date(item.decided_at).toLocaleString()}</strong><p className="whitespace-pre-wrap break-words">{item.review_note}</p></div>}
  {item.state==="approved"&&<InstitutionSetup application={item.id}/>}
 </article>;
}
export default function PartnershipInbox(){
 const [state,setState]=useState("pending"),[offset,setOffset]=useState(0),[version,setVersion]=useState(0);
 const [result,setResult]=useState(null),[notice,setNotice]=useState("");
 const key=[state,offset,version].join("-");
 useEffect(()=>{
  let active=true;
  partnershipRequest("review",{action:"list",state,offset}).then(data=>{if(active)setResult({key,data});})
    .catch(()=>{if(active)setResult({key,error:true});});
  return ()=>{active=false;};
 },[key,offset,state]);
 const current=result?.key===key?result:null;
 function load(next,start=0,message=""){setState(next);setOffset(start);setNotice(message);setVersion(n=>n+1);}
 return <section className="space-y-5">
  <Link className="btn-secondary inline-flex" href="/dashboard/admin/demos">Demo settings and schedule →</Link>
  <h1 className="text-2xl font-extrabold text-[#173472]">Institution partnerships</h1>
  <div className="flex flex-wrap gap-2">{["pending","approved","declined"].map(s=><button key={s} onClick={()=>load(s)} aria-pressed={state===s} className={state===s?"btn-primary":"btn-secondary"}>{s[0].toUpperCase()+s.slice(1)}</button>)}
    <button className="btn-secondary" onClick={()=>load(state,offset)}>Refresh</button></div>
  {notice&&<p role="status">{notice}</p>}
  {!current&&<p>Loading applications…</p>}
  {current?.error&&<p role="alert">Unable to load applications. Check your administrator session and refresh.</p>}
  {current?.data?.items.length===0&&<p>No {state} applications on this page.</p>}
  {current?.data?.items.map(item=><Application key={item.id} item={item} done={msg=>load(state,0,msg)}/>)}
  <div className="flex gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>load(state,offset-10)}>Previous</button>}
   {current?.data?.hasMore&&<button className="btn-secondary" onClick={()=>load(state,offset+10)}>Next</button>}</div>
 </section>;
}

"use client";
import {useEffect,useState} from "react";
import Image from "next/image";
import {partnershipRequest} from "@/lib/partnershipRequest";

const call=(op,data={})=>partnershipRequest("campus",{op,...data});

export default function PartnerSpaces({compact=false}){
 const [partners,setPartners]=useState([]);
 useEffect(()=>{
  let active=true;
  call("partners").then(r=>{if(active)setPartners(r.items);}).catch(()=>{});
  return ()=>{active=false;};
 },[]);
 return partners.map(p=><section key={p.id} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5" style={{borderTop:"4px solid "+p.color}}>
  <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">Official TuLinkUp partner</span>
  <h2 className="text-xl font-bold text-[#173472]">{p.name}</h2>
  {!compact&&p.member&&<Hub campus={p.id}/>}
 </section>);
}

function Hub({campus}){
 const [page,setPage]=useState(null),[offset,setOffset]=useState(0);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function load(start,change){
  if(busy)return;
  setBusy(true);setMessage("");
  let saved=false;
  try{
   if(change){await call(change.op,{campus,...change.data});saved=true;change.form?.reset();}
   const result=await call("hub",{campus,offset:start});
   setPage(result);setOffset(start);
   if(saved)setMessage(change.op==="ask"?"Question sent. Check here for a reply.":"Question withdrawn.");
  }catch(e){
   if(saved||[401,403,404].includes(e.status))setPage(null);
   setMessage(saved?"Saved. Reopen to refresh.":e.status===429?"You can ask five questions per hour. Try again later.":"Unable to load or update this campus. Check your access and try again.");
  }finally{setBusy(false);}
 }
 function ask(e){
  e.preventDefault();
  const form=e.currentTarget,f=new FormData(form);
  void load(0,{op:"ask",form,data:{question:f.get("question"),consent:f.has("consent")}});
 }
 return <>
  <button className="btn-secondary" disabled={busy} aria-expanded={!!page} onClick={()=>{if(page){setPage(null);setMessage("");}else void load(0);}}>
   {busy?"Please wait…":page?"Close resources and Q&A":"School resources and Q&A"}
  </button>
  {message&&<p role="status">{message}</p>}
  {page&&<div className="space-y-5">
   {page.logo&&<Image unoptimized src={page.logo} alt="" width={64} height={64}/>}
   <p className="whitespace-pre-wrap break-words">{page.summary}</p>
   <h3 className="font-bold">School resources</h3>
   {page.resources.length===0&&<p>No resources yet.</p>}
   {page.resources.map(r=><a key={r.id} className="block break-words rounded-xl bg-slate-50 p-3 font-semibold text-[#26469b]" href={r.url} target="_blank" rel="noopener noreferrer nofollow">{r.title} ↗<span className="block text-sm font-normal">{new URL(r.url).hostname}</span></a>)}
   <form className="space-y-3" onSubmit={ask}>
    <label className="block font-bold">Ask school staff
     <textarea disabled={busy} className="mt-2 block w-full rounded-lg border p-3 font-normal" name="question" required minLength={5} maxLength={600}/>
    </label>
    <p className="text-sm">Only you and school staff can see your question by default. Leave out personal details.</p>
    <label className="block"><input disabled={busy} type="checkbox" name="consent"/> Allow staff to share my question and their reply with current campus students without my name.</label>
    <button className="btn-primary" disabled={busy}>Send question</button>
   </form>
   <h3 className="font-bold">Your questions and campus answers</h3>
   {!page.items.length&&<p>No questions yet.</p>}
   {page.items.map(q=><article className="space-y-2 break-words rounded-xl bg-slate-50 p-4" key={q.id}>
    <p className="text-xs">{q.mine?"Your question · ":""}{q.shared?"Shared with campus":"Private"}</p>
    <h4 className="font-semibold">{q.question}</h4>
    <p className="whitespace-pre-wrap">{q.answer||"Awaiting a reply"}</p>
    {q.mine&&<button className="btn-secondary" disabled={busy} onClick={()=>{if(window.confirm("Withdraw this question and its reply from view?"))void load(0,{op:"withdraw",data:{id:q.id}});}}>Withdraw question</button>}
   </article>)}
   <div className="flex flex-wrap gap-2">
    {!!offset&&<button className="btn-secondary" disabled={busy} onClick={()=>load(offset-15)}>Previous</button>}
    <button className="btn-secondary" disabled={busy} onClick={()=>load(0)}>Refresh</button>
    {page.more&&<button className="btn-secondary" disabled={busy} onClick={()=>load(offset+15)}>Next</button>}
   </div>
  </div>}
 </>;
}

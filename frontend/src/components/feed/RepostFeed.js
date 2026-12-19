"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {sharingRequest} from "@/lib/contentSharing.mjs";
export default function RepostFeed({compact=false,onSeeAll}){
 const [page,setPage]=useState(null),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [report,setReport]=useState(null),[reason,setReason]=useState("");
 useEffect(()=>{
  const update=()=>setRevision(v=>v+1);
  window.addEventListener("tulinkup:reposts",update);window.addEventListener("focus",update);
  return()=>{window.removeEventListener("tulinkup:reposts",update);window.removeEventListener("focus",update);};
 },[]);
 useEffect(()=>{
  const c=new AbortController();
  sharingRequest({action:"feed",offset},c.signal).then(data=>setPage({offset,revision,data})).catch(e=>{if(!c.signal.aborted)setPage({offset,revision,error:e.message});});
  return()=>c.abort();
 },[offset,revision]);
 async function act(body){
  setBusy(true);setNotice("");
  try{await sharingRequest(body);setNotice(body.action==="report"?"Report submitted.":"Repost removed.");setReport(null);setReason("");setRevision(v=>v+1);}
  catch(e){setNotice(e.message);}finally{setBusy(false);}
 }
 const current=page?.offset===offset&&page?.revision===revision?page:null;
 if(compact&&(!current?.data||!current.data.items.length))return null;
 return <section className="space-y-3">
  <div className="flex items-center justify-between"><h2 className="text-lg font-bold text-[#173472]">Community reposts</h2><button className="btn-secondary" onClick={compact?onSeeAll:()=>setRevision(v=>v+1)}>{compact?"See all":"Refresh"}</button></div>
  {notice&&<p role="status">{notice}</p>}
  {!current?<p role="status">Loading reposts…</p>:current.error?<p role="alert">{current.error}</p>:<>
   {!current.data.items.length&&<p className="panel p-4 text-sm">No visible reposts on this page.</p>}
   {(compact?current.data.items.slice(0,3):current.data.items).map(item=><article key={item.id} className="panel space-y-3 p-4">
    <div className="flex justify-between gap-2"><p className="text-sm font-semibold">{item.actor} reposted</p><time className="text-xs text-[#68758c]" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString()}</time></div>
    {item.thoughts&&<p className="whitespace-pre-wrap break-words">{item.thoughts}</p>}
    <Link href={item.target.path} className="block space-y-1 rounded-xl border border-[#dce3ee] p-3 hover:border-[#26469b]">
     <p className="text-xs text-[#68758c]">{item.target.author}</p>
     <h3 className="break-words font-bold text-[#26469b]">{item.target.title}</h3>
     {item.target.description&&<p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{item.target.description}</p>}
     <p className="text-sm font-semibold text-[#26469b]">View original →</p>
    </Link>
    {item.own?<button className="btn-secondary" disabled={busy} onClick={()=>act({action:"undo",kind:item.target.kind,id:item.target.id})}>Undo repost</button>:<button className="text-sm text-[#68758c]" disabled={busy} onClick={()=>{setReport(report===item.id?null:item.id);setReason("");}}>Report repost</button>}
    {report===item.id&&<div className="space-y-2"><label className="block text-sm">Why are you reporting this?<textarea className="w-full rounded-lg border p-2" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><button className="btn-primary" disabled={busy||!reason.trim()} onClick={()=>act({action:"report",repostId:item.id,reason})}>Submit report</button></div>}
   </article>)}
   {!compact&&<div className="flex gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>setOffset(v=>Math.max(0,v-20))}>Previous</button>}{current.data.more&&<button className="btn-secondary" onClick={()=>setOffset(v=>v+20)}>Next</button>}</div>}
  </>}
 </section>;
}

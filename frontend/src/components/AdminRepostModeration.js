"use client";
import {useEffect,useState} from "react";
async function request(body,signal){
 const r=await fetch("/api/sharing",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({admin:true,request:body}),signal,cache:"no-store"});
 const data=await r.json();
 if(!r.ok||!data?.success)throw Error(data?.message||"Moderation unavailable.");
 return data;
}
export default function AdminRepostModeration(){
 const [hidden,setHidden]=useState(false),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0),[page,setPage]=useState(null);
 const [analytics,setAnalytics]=useState(null);
 const [selected,setSelected]=useState(null),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 useEffect(()=>{const c=new AbortController();request({action:"analytics"},c.signal).then(setAnalytics).catch(()=>{});return()=>c.abort();},[revision]);
 useEffect(()=>{
  const c=new AbortController();request({action:"list",hidden,offset},c.signal).then(data=>setPage({data,hidden,offset,revision})).catch(e=>{if(!c.signal.aborted)setPage({error:e.message,hidden,offset,revision});});
  return()=>c.abort();
 },[hidden,offset,revision]);
 async function act(){
  setBusy(true);setNotice("");
  try{await request({action:selected.action,id:selected.id,note});setSelected(null);setNote("");setNotice("Moderation decision saved.");setRevision(v=>v+1);}
  catch(e){setNotice(e.message);}finally{setBusy(false);}
 }
 const current=page?.hidden===hidden&&page?.offset===offset&&page?.revision===revision?page:null;
 return <section className="space-y-4">
  <h1 className="text-2xl font-bold">Repost moderation</h1>
  {analytics&&<section className="panel space-y-2 p-4"><h2 className="font-bold">Sharing activity</h2><p>Stored non-hidden reposts: {analytics.reposts}</p>
    <p className="text-sm text-[#68758c]">Signed-in share actions over the last 30 days (not confirmed external shares).</p>
    <div className="flex flex-wrap gap-3">{analytics.channels.map(x=><span key={x.channel} className="rounded-lg bg-slate-50 p-2">{x.channel}: {x.total}</span>)}</div>
    <div className="flex flex-wrap gap-3">{analytics.byKind.map(x=><span key={x.kind} className="text-sm">{x.kind}: {x.total}</span>)}</div>
  </section>}
  <div className="flex flex-wrap gap-2">{[false,true].map(v=><button key={String(v)} className="btn-secondary" aria-pressed={v===hidden} onClick={()=>{setHidden(v);setOffset(0);setSelected(null);}}>{v?"Hidden reposts":"Open reports"}</button>)}<button className="btn-secondary" onClick={()=>setRevision(v=>v+1)}>Refresh</button></div>
  {notice&&<p role="status">{notice}</p>}
  {!current?<p>Loading…</p>:current.error?<p role="alert">{current.error}</p>:<>
   {!current.data.items.length&&<p>No reposts on this page.</p>}
   {current.data.items.map(item=><article key={item.id} className="panel space-y-2 p-4">
    <h2 className="font-bold">{item.actor}</h2><p className="text-sm break-all">{item.kind} · {item.targetId}</p>
    <p className="whitespace-pre-wrap break-words">{item.thoughts||"Reposted without commentary."}</p>
    {item.reports.map((reason,i)=><p key={i} className="rounded-lg bg-slate-50 p-2 break-words text-sm">Report: {reason}</p>)}
    <div className="flex gap-2">{(hidden?["restore"]:["hide","dismiss"]).map(action=><button key={action} className="btn-secondary" disabled={busy} onClick={()=>{setSelected({id:item.id,action});setNote("");}}>{action==="hide"?"Hide repost":action==="restore"?"Restore repost":"Dismiss reports"}</button>)}</div>
    {selected?.id===item.id&&<div className="space-y-2"><label className="block">Moderation note<textarea maxLength={500} className="w-full rounded-lg border p-2" value={note} onChange={e=>setNote(e.target.value)}/></label><button className="btn-primary" disabled={busy||!note.trim()} onClick={act}>Confirm {selected.action}</button><button className="btn-secondary" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button></div>}
   </article>)}
   {offset>0&&<button className="btn-secondary" onClick={()=>setOffset(v=>Math.max(0,v-20))}>Previous</button>}{current.data.more&&<button className="btn-secondary" onClick={()=>setOffset(v=>v+20)}>Next</button>}
  </>}
 </section>;
}

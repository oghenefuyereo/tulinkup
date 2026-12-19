"use client";
import {useCallback,useEffect,useRef,useState} from "react";

const card="panel min-w-0 space-y-4 break-words p-5";
const titles={approved:"Employer account approved",declined:"Changes requested",suspended:"Employer account suspended",message:"TuLinkUp Administration message"};
export const officialTitle=kind=>titles[kind]||"Official message";
const when=v=>v?new Date(v).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}):"";
const action="btn-secondary";

function useSupportData(request,mode,params,poll=false){
 const key=JSON.stringify(params),[version,bump]=useState(0),[snapshot,set]=useState(null);
 const refresh=useCallback(()=>bump(v=>v+1),[]);
 useEffect(()=>{
  let active=true;
  request(mode,JSON.parse(key)).then(data=>{if(active)set({key,data});}).catch(()=>{if(active)set({key,error:"Could not load official messages. Refresh to try again."});});
  return()=>{active=false;};
 },[key,mode,request,version]);
 useEffect(()=>{
  if(!poll)return;
  const update=()=>{if(document.visibilityState==="visible")refresh();};
  const timer=setInterval(update,45000);window.addEventListener("focus",update);
  return()=>{clearInterval(timer);window.removeEventListener("focus",update);};
 },[poll,refresh]);
 const current=snapshot?.key===key?snapshot:null;
 return {data:current?.data,error:current?.error,refresh};
}
export function useEmployerSupportSummary(request){
 return useSupportData(request,"employer",{op:"supportSummary"},true);
}

export function SupportThread({request,mode="employer",companyId,onChanged}){
 const admin=mode==="admin",company=admin?{id:companyId}:{};
 const [page,setPage]=useState(0),[body,setBody]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[locallyRead,setRead]=useState({});
 const [readVersion,retryRead]=useState(0),pending=useRef(null),sendKey=useRef(null),sending=useRef(false);
 const {data,error,refresh}=useSupportData(request,mode,{op:"supportThread",...company,page},page===0);
 // Mark only the incoming messages actually loaded in this open, visible thread.
 const unread=(data?.items||[]).filter(m=>m.fromAdmin!==admin&&!m.readAt&&!locallyRead[m.id]).map(m=>m.id);
 const unreadKey=JSON.stringify(unread);
 useEffect(()=>{
  const ids=JSON.parse(unreadKey);if(!ids.length)return;
  let active=true;
  function read(){
   if(document.visibilityState!=="visible"||pending.current===unreadKey)return;
   pending.current=unreadKey;
   request(mode,{op:"supportRead",...(admin?{id:companyId}:{}),ids}).then(()=>{
    if(active){setRead(previous=>({...previous,...Object.fromEntries(ids.map(id=>[id,true]))}));onChanged?.();}
   }).catch(()=>{if(active)setNotice("Could not mark these messages as read. Refresh to try again.");})
   .finally(()=>{if(pending.current===unreadKey)pending.current=null;});
  }
  read();document.addEventListener("visibilitychange",read);
  return()=>{active=false;document.removeEventListener("visibilitychange",read);};
 },[request,mode,admin,companyId,unreadKey,onChanged,readVersion]);
 async function send(e){
  e.preventDefault();const text=body.trim();if(!text||sending.current)return;
  sending.current=true;setBusy(true);setNotice("");
  if(sendKey.current?.body!==text)sendKey.current={body:text,id:crypto.randomUUID()};
  try{
   await request(mode,{op:"supportSend",...company,body:text,requestId:sendKey.current.id});
   sendKey.current=null;setBody("");setPage(0);refresh();onChanged?.();
  }catch(err){setNotice(err.status===429?"Too many messages. Try again later.":"Could not confirm sending. Retry the same message safely.");}
  finally{sending.current=false;setBusy(false);}
 }
 return <section className={card} aria-label="Official support conversation">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="text-lg font-bold text-[#173472]">{admin?data?.name||"Employer conversation":"TuLinkUp Administration"}</h2>
    <p className="text-sm text-slate-600">{admin?"Official employer support":"Official platform messages and support"}</p></div>
   <button type="button" className={action} onClick={()=>{refresh();retryRead(v=>v+1);}}>Refresh</button>
  </div>
  {error&&<p role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Loading messages…</p>}
  {data&&<>
   {data.more&&<button type="button" className={action} onClick={()=>setPage(p=>p+1)}>Older messages</button>}
   {page>0&&<button type="button" className={action} onClick={()=>setPage(p=>p-1)}>Newer messages</button>}
   {!data.items.length&&<p className="text-slate-600">No official messages yet.</p>}
   <div className="space-y-3">
    {[...data.items].reverse().map(m=>{
     const mine=m.fromAdmin===admin;
     return <article key={m.id} className={"max-w-[95%] rounded-xl border p-3 sm:max-w-[85%] "+(mine?"ml-auto border-blue-100 bg-blue-50":"border-slate-200 bg-slate-50")}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600"><strong className="text-[#173472]">{m.fromAdmin?"TuLinkUp Administration":admin?data.name:"You"}</strong><time dateTime={m.createdAt}>{when(m.createdAt)}</time></div>
      {m.kind!=="message"&&<p className="mt-2 font-bold text-[#173472]">{officialTitle(m.kind)}</p>}
      <p className="mt-2 whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{m.body}</p>
      {mine&&<p className="mt-1 text-xs text-slate-500">{m.readAt?"Read":"Sent"}</p>}
     </article>;
    })}
   </div>
   {data.state==="suspended"?<p className="text-sm text-slate-600">This account is suspended. Existing access restrictions remain in effect.</p>:
    <form className="space-y-2 border-t pt-4" onSubmit={send}>
     <label className="block text-sm font-semibold">Write a message
      <textarea value={body} onChange={e=>setBody(e.target.value)} required maxLength={1500} rows={3} disabled={busy} className="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 font-normal" placeholder="Type your message…"/>
     </label>
     <button type="submit" className="btn-primary" disabled={busy||!body.trim()}>{busy?"Sending…":"Send message"}</button>
    </form>}
  </>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
 </section>;
}

export function AdminEmployerSupport({request,selected,onSelect}){
 const [page,setPage]=useState(0);
 const {data,error,refresh}=useSupportData(request,"admin",{op:"supportInbox",page},true);
 return <section className="space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold text-[#173472]">Employer support inbox</h2><button type="button" className={action} onClick={refresh}>Refresh inbox</button></div>
  {selected?<><button type="button" className={action} onClick={()=>{onSelect(null);refresh();}}>← All employer conversations</button>
   <SupportThread key={selected} request={request} mode="admin" companyId={selected} onChanged={refresh}/></>:
   <div className={card}>
    {error&&<p role="alert">{error}</p>}
    {!data&&!error&&<p role="status">Loading inbox…</p>}
    {data&&!data.items.length&&<p>No employer conversations yet. Open an employer below to start one.</p>}
    {data?.items.map(item=><button type="button" key={item.id} onClick={()=>onSelect(item.id)}
      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50">
      <span className="min-w-0"><strong className="block break-words text-[#173472]">{item.name}</strong><span className="block text-xs text-slate-600">{item.email} · {when(item.latest_at)}</span></span>
      {Number(item.unread)>0?<span className="rounded-full bg-[#26469b] px-3 py-1 text-xs font-bold text-white">{item.unread} unread</span>:<span className="text-sm font-semibold text-[#26469b]">Open →</span>}
    </button>)}
    <div className="flex gap-2">{page>0&&<button type="button" className={action} onClick={()=>setPage(p=>p-1)}>Previous</button>}{data?.more&&<button type="button" className={action} onClick={()=>setPage(p=>p+1)}>Next</button>}</div>
   </div>}
 </section>;
}

"use client";
import {useEffect,useState} from "react";
import {AnnouncementCard} from "./PlatformAnnouncementFeed";

const field="w-full rounded-lg border border-[#ccd5e5] bg-white p-2.5 text-sm";
const panel="rounded-xl border border-[#dbe2ed] bg-white p-4 sm:p-5 space-y-3";
const audience={everyone:"Everyone",student:"Students",tutor:"Tutors",institution:"Institutions"};
function local(value){const d=new Date(value);return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16):"";}
function blank(){return {id:crypto.randomUUID(),title:"",body:"",audience:"everyone",image_url:"",action_url:"",action_label:"",starts_at:local(Date.now()),ends_at:"",published:false,pinned:false,notify:false};}
async function request(body){
 const response=await fetch("/api/platform-announcements",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
 const data=await response.json();
 if(!response.ok||data?.success!==true)throw Error(data?.message||"Announcement request failed.");
 return data;
}
function status(a){return a.removed_at?"Deleted":!a.published?"Draft":Date.parse(a.starts_at)>Date.now()?"Scheduled":a.ends_at&&Date.parse(a.ends_at)<=Date.now()?"Expired":"Published";}
export default function AdminPlatformAnnouncements(){
 const [page,setPage]=useState({offset:0,version:0});
 const [result,setResult]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const pageKey=JSON.stringify(page);
 useEffect(()=>{
  let alive=true;
  request({action:"list",offset:page.offset}).then(data=>{if(alive)setResult({key:pageKey,...data});}).catch(e=>{if(alive)setResult({key:pageKey,error:e.message});});
  return ()=>{alive=false;};
 },[page.offset,pageKey]);
 const data=result?.key===pageKey?result:null;
 const refresh=()=>setPage(p=>({...p,version:p.version+1}));
 function edit(a){setNotice("");setError("");setDraft({...a,image_url:a.image_url??"",action_url:a.action_url??"",action_label:a.action_label??"",starts_at:local(a.starts_at),ends_at:a.ends_at?local(a.ends_at):""});}
 const set=(key,value)=>setDraft(p=>({...p,[key]:value}));
 async function save(e){
  e.preventDefault();if(busy)return;
  setBusy(true);setError("");setNotice("");
  try{
   const body={action:draft.version===undefined?"create":"update",id:draft.id,...(draft.version===undefined?{}:{version:draft.version}),title:draft.title,body:draft.body,audience:draft.audience,
    image_url:draft.image_url.trim()||null,action_url:draft.action_url.trim()||null,action_label:draft.action_label.trim()||null,
    starts_at:new Date(draft.starts_at).toISOString(),ends_at:draft.ends_at?new Date(draft.ends_at).toISOString():null,published:draft.published,pinned:draft.pinned,notify:draft.notify};
   await request(body);setDraft(null);setNotice("Announcement saved.");setPage(p=>({offset:0,version:p.version+1}));
  }catch(e){setError(e.message);}finally{setBusy(false);}
 }
 async function change(a,action){
  if(busy||!window.confirm(action==="delete"?"Delete this announcement? It will no longer appear to users.":action==="publish"?"Publish this announcement using its scheduled dates and notification settings?":"Unpublish this announcement?"))return;
  setBusy(true);setError("");setNotice("");
  try{await request({action,id:a.id,version:a.version});if(draft?.id===a.id)setDraft(null);setNotice("Announcement updated.");refresh();}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <div className="space-y-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-extrabold text-[#173472]">Platform announcements</h1><p className="text-sm text-[#68758c]">Manage platform updates and scheduled notices.</p></div><button className="btn-primary" disabled={busy||Boolean(draft)} onClick={()=>{setError("");setNotice("");setDraft(blank());}}>Create announcement</button></header>
  {notice&&<p role="status" className="text-green-700">{notice}</p>}
  {error&&!draft&&<p role="alert" className="text-red-700">{error}</p>}
  {draft&&<form onSubmit={save} className={panel}>
   <h2 className="text-lg font-bold">{draft.version===undefined?"Create announcement":"Edit announcement"}</h2>
   <fieldset disabled={busy} className="space-y-3">
    <label className="block">Title<input className={field} value={draft.title} required maxLength={150} onChange={e=>set("title",e.target.value)}/></label>
    <label className="block">Message<textarea className={field} rows={5} value={draft.body} required maxLength={4000} onChange={e=>set("body",e.target.value)}/></label>
    <label className="block">Audience<select className={field} value={draft.audience} onChange={e=>set("audience",e.target.value)}>{Object.entries(audience).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
    <div className="grid gap-3 sm:grid-cols-2">
     <label>Publication date (local time)<input type="datetime-local" required className={field} value={draft.starts_at} onChange={e=>set("starts_at",e.target.value)}/></label>
     <label>Expiration (optional)<input type="datetime-local" className={field} value={draft.ends_at} onChange={e=>set("ends_at",e.target.value)}/></label>
    </div>
    <label className="block">Image URL (optional)<input className={field} maxLength={1000} placeholder="https://… or /images/…" value={draft.image_url} onChange={e=>set("image_url",e.target.value)}/></label>
    <div className="grid gap-3 sm:grid-cols-2">
     <label>Action label (optional)<input className={field} maxLength={60} value={draft.action_label} onChange={e=>set("action_label",e.target.value)}/></label>
     <label>Destination (optional)<input className={field} maxLength={1000} placeholder="/courses or https://…" value={draft.action_url} onChange={e=>set("action_url",e.target.value)}/></label>
    </div>
    <label className="flex gap-2"><input type="checkbox" checked={draft.pinned} onChange={e=>set("pinned",e.target.checked)}/>Pin announcement</label>
    <label className="flex gap-2"><input type="checkbox" checked={draft.published} onChange={e=>set("published",e.target.checked)}/>Publish using selected dates</label>
    <label className="flex gap-2"><input type="checkbox" disabled={Boolean(draft.notified_at)} checked={draft.notify} onChange={e=>set("notify",e.target.checked)}/>Send in-app notification once when active</label>
    {draft.notified_at&&<p className="text-xs text-[#68758c]">Already sent to {draft.notified_count} platform account(s). Editing will not send again.</p>}
    <p className="text-xs text-[#68758c]">Institution-only portal accounts see announcements in their school dashboard; notifications go to eligible verified platform accounts. Images should be trusted public HTTPS files, not private links.</p>
   </fieldset>
   {draft.title.trim()&&<div><h3 className="mb-2 text-sm font-semibold">Preview</h3><AnnouncementCard item={draft}/></div>}
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   <div className="flex gap-3"><button className="btn-primary" disabled={busy}>{busy?"Saving…":"Save announcement"}</button><button type="button" className="btn-secondary" disabled={busy} onClick={()=>{setDraft(null);setError("");}}>Cancel</button></div>
  </form>}
  <section className={panel}>
   <div className="flex justify-between gap-2"><h2 className="text-lg font-bold">Announcement history</h2><button className="btn-secondary" disabled={busy} onClick={refresh}>Refresh</button></div>
   {!data?<p role="status">Loading…</p>:data.error?<p role="alert">{data.error}</p>:<>
    {!data.items.length&&<p>No announcements yet.</p>}
    {data.items.map(a=><article className="space-y-3 border-t border-[#e5e9f0] pt-4" key={a.id}>
     <div className="flex flex-wrap gap-2 items-center"><span className="rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold">{status(a)}</span><span className="text-sm">{audience[a.audience]}</span>{a.notified_at&&<span className="text-xs text-[#68758c]">Notified {a.notified_count}</span>}</div>
     <AnnouncementCard item={a}/>
     <p className="text-xs text-[#68758c]">{new Date(a.starts_at).toLocaleString()} – {a.ends_at?new Date(a.ends_at).toLocaleString():"No expiration"}</p>
     {!a.removed_at&&<div className="flex flex-wrap gap-2"><button className="btn-secondary" disabled={busy||Boolean(draft)} onClick={()=>edit(a)}>Edit</button><button className="btn-secondary" disabled={busy||Boolean(draft)} onClick={()=>change(a,a.published?"unpublish":"publish")}>{a.published?"Unpublish":"Publish"}</button><button className="btn-secondary text-red-700" disabled={busy||Boolean(draft)} onClick={()=>change(a,"delete")}>Delete</button></div>}
    </article>)}
    <div className="flex gap-3">{page.offset>0&&<button className="btn-secondary" onClick={()=>setPage(p=>({...p,offset:p.offset-20}))}>Previous</button>}{data.more&&<button className="btn-secondary" onClick={()=>setPage(p=>({...p,offset:p.offset+20}))}>Next</button>}</div>
   </>}
  </section>
 </div>;
}

"use client";
import {useEffect,useState,useRef} from "react";
import {courseRequest} from "@/lib/coursesClient";
const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6 space-y-4";
const field="w-full rounded-xl border border-[#ccd5e5] px-3 py-2 text-sm";
const date=v=>new Date(v).toLocaleString();
const local=v=>{if(!v)return "";const d=new Date(v);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
export default function CourseNotices({base,owner=false,lessonId=null}){
 const [result,setResult]=useState(null),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[title,setTitle]=useState(""),[body,setBody]=useState("");
 const [selected,setSelected]=useState(""),[due,setDue]=useState("");
 const request=useRef(null);
 useEffect(()=>{
  const controller=new AbortController();
  courseRequest(base+"/notices",{method:"POST",body:{action:"list",offset},signal:controller.signal})
   .then(data=>{if(!controller.signal.aborted)setResult({base,offset,data});})
   .catch(e=>{if(!controller.signal.aborted)setResult({base,offset,error:e.message});});
  return ()=>controller.abort();
 },[base,offset,refresh]);
 const current=result?.base===base&&result.offset===offset?result:null;
 const data=current?.data;
 async function save(payload,done){
  setBusy(true);setError("");
  try{await courseRequest(base+"/notices",{method:"POST",body:payload});done?.();setRefresh(v=>v+1);}
  catch(e){setError(e.message);}
  finally{setBusy(false);}
 }
 function publish(e){
  e.preventDefault();
  const values={title:title.trim(),body:body.trim()};
  const signature=JSON.stringify(values);
  if(request.current?.signature!==signature)request.current={signature,id:crypto.randomUUID()};
  save({action:"publish",announcementId:request.current.id,...values},()=>{request.current=null;setTitle("");setBody("");setOffset(0);});
 }
 const tasks=(data?.assignments??[]).filter(a=>!lessonId||a.lessonId===lessonId);
 return <section className={panel}>
  <h2 className="text-lg font-extrabold text-[#173472]">{lessonId?"Assignment deadlines":"Course announcements and deadlines"}</h2>
  {!data&&<p role="status">{current?.error??"Loading…"} {current?.error&&<button className="btn-secondary" onClick={()=>setRefresh(v=>v+1)}>Retry</button>}</p>}
  {data&&<>
   {!lessonId&&<>
    <h3 className="font-bold">Announcements</h3>
    {owner&&<form className="space-y-2" onSubmit={publish}>
      <label className="block">Title<input className={field} value={title} onChange={e=>setTitle(e.target.value)} maxLength={150} required disabled={busy}/></label>
      <label className="block">Message<textarea className={field} value={body} onChange={e=>setBody(e.target.value)} maxLength={4000} rows={3} required disabled={busy}/></label>
      <button className="btn-primary" disabled={busy||!title.trim()||!body.trim()}>Publish announcement</button>
    </form>}
    {!data.announcements.length&&<p className="text-sm">No announcements yet.</p>}
    {data.announcements.map(a=><article key={a.id} className="rounded-xl border p-3"><h4 className="font-bold break-words">{a.title}</h4><time className="text-xs text-[#576782]">{date(a.publishedAt)}</time><p className="whitespace-pre-wrap break-words text-sm mt-2">{a.body}</p></article>)}
    {(offset>0||data.more)&&<div className="flex gap-2"><button className="btn-secondary" disabled={!offset} onClick={()=>setOffset(v=>v-10)}>Previous</button><button className="btn-secondary" disabled={!data.more} onClick={()=>setOffset(v=>v+10)}>Next</button></div>}
    <h3 className="font-bold">Assignment deadlines</h3>
   </>}
   {owner&&!lessonId&&tasks.length>0&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();if(due)save({action:"deadline",activityId:selected,dueAt:new Date(due).toISOString()});}}>
    <label className="block">Assignment or project<select className={field} value={selected} onChange={e=>{setSelected(e.target.value);setDue(local(tasks.find(a=>a.activityId===e.target.value)?.dueAt));}} disabled={busy} required><option value="">Choose activity</option>{tasks.map(a=><option key={a.activityId} value={a.activityId}>{a.lesson} — {a.title}</option>)}</select></label>
    <label className="block">Deadline (your local time)<input className={field} type="datetime-local" value={due} onChange={e=>setDue(e.target.value)} disabled={busy||!selected} required/></label>
    <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy||!selected||!due}>Save deadline</button><button type="button" className="btn-secondary" disabled={busy||!selected} onClick={()=>save({action:"deadline",activityId:selected,dueAt:null},()=>setDue(""))}>Remove deadline</button></div>
    <p className="text-xs text-[#576782]">Reminders appear in Notifications within 24 hours of the deadline. Deadlines do not block late submissions.</p>
   </form>}
   {!tasks.some(a=>a.dueAt)&&<p className="text-sm">No deadlines set.</p>}
   {tasks.filter(a=>a.dueAt).map(a=><div key={a.activityId} className="flex flex-wrap justify-between gap-2 border-b py-2 text-sm"><span className="break-words">{a.lesson} — {a.title}</span><time className="font-semibold">{date(a.dueAt)}</time></div>)}
  </>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </section>;
}

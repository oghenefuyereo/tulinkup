"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import {courseRequest} from "@/lib/coursesClient";
import {sessionTime} from "@/lib/courseSessionTime.mjs";

const panel="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6";
const field="mt-1 block w-full min-w-0 rounded-xl border border-slate-300 bg-white p-2.5 text-sm";
const muted="text-sm leading-6 text-slate-600";
const status={passed:"Passed",not_passed:"Not passed",submitted:"Awaiting review",revise:"Revision requested",not_started:"Not started"};
const post=(base,route,body)=>courseRequest(base+route,{method:"POST",body});
function useAction(){
 const lock=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 async function run(fn){
  if(lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{await fn();}catch(err){setError(err.message);}finally{lock.current=false;setBusy(false);}
 }
 return {busy,error,run};
}
function Pager({offset,more,step,busy,load}){
 if(!offset&&!more)return null;
 return <div className="flex justify-between gap-2">
  <button className="btn-secondary" disabled={busy||!offset} onClick={()=>load(offset-step)}>Previous</button>
  <button className="btn-secondary" disabled={busy||!more} onClick={()=>load(offset+step)}>Next</button>
 </div>;
}
function GradeTable({grades}){
 const graded=grades.filter(g=>g.marks!==null);
 const earned=graded.reduce((n,g)=>n+g.marks,0),possible=graded.reduce((n,g)=>n+g.points,0);
 return <div className="space-y-2">
  <p className={muted}>{grades.length?graded.length+" of "+grades.length+" assessments graded":"No assessments in this course."}{possible>0&&" · "+earned+" / "+possible+" graded points ("+Math.round(100*earned/possible)+"%)"}</p>
  {grades.length>0&&<div className="overflow-x-auto"><table className="w-full text-left text-sm">
   <thead><tr className="border-b border-slate-200"><th scope="col" className="p-2">Assessment</th><th scope="col" className="p-2">Score</th><th scope="col" className="p-2">Requirement</th><th scope="col" className="p-2">Status</th></tr></thead>
   <tbody>{grades.map(g=><tr key={g.activityId} className="border-b border-slate-100">
    <td className="p-2"><span className="block font-semibold break-words">{g.title}</span><span className={muted}>{g.lesson} · {g.kind.replaceAll("_"," ")}</span></td>
    <td className="p-2 whitespace-nowrap">{g.marks??"—"} / {g.points}</td>
    <td className="p-2">{g.passPercent===0&&g.kind!=="quiz"?"Final grade":g.passPercent+"%"}</td>
    <td className="p-2">{status[g.state]??g.state}</td>
   </tr>)}</tbody>
  </table></div>}
 </div>;
}
export function Gradebook({base,owner=false}){
 const [page,setPage]=useState(null);
 const {busy,error,run}=useAction();
 const offset=page?.offset??0;
 async function load(start){const data=await post(base,"/gradebook",{offset:start});setPage({...data,offset:start});}
 function save(e){
  e.preventDefault();
  const value=Number(new FormData(e.currentTarget).get("pass"));
  if(!window.confirm("Save this passing requirement? It will lock when the first learner enrols."))return;
  run(async()=>{await post(base,"/completion-policy",{manualPassPercent:value});await load(offset);});
 }
 return <section className={panel}>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-bold text-[#173472]">{owner?"Course gradebook":"My grades"}</h2>
   <button className="btn-secondary" disabled={busy} onClick={()=>run(()=>load(offset))}>{busy?"Loading…":page?"Refresh":"View grades"}</button>
  </div>
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  {page&&<>
   <p className={muted}>Assignments and projects: {page.manualPassPercent===0?"a final grade is required":page.manualPassPercent+"% minimum on each assessment"}. Quizzes use their own passing score. Totals show graded work only.</p>
   {owner&&page.canEdit&&<form className="flex flex-wrap items-end gap-3" onSubmit={save} key={page.manualPassPercent}>
    <label className="text-sm font-semibold">Manual assessment pass percentage<input className={field} name="pass" type="number" min={0} max={100} step={1} defaultValue={page.manualPassPercent} required disabled={busy}/></label>
    <button className="btn-primary" disabled={busy}>Save completion rule</button>
   </form>}
   {owner&&!page.canEdit&&<p className={muted}>The completion rule is locked after enrolment begins.</p>}
   {!page.items.length&&<p className={muted}>No learner grades to show yet.</p>}
   {page.items.map(r=><article key={r.learnerId} className="space-y-3 border-t border-slate-200 pt-3">
    {owner&&<h3 className="font-semibold break-words">{r.name}</h3>}<GradeTable grades={r.grades}/>
   </article>)}
   <Pager offset={offset} more={page.more} step={6} busy={busy} load={start=>run(()=>load(start))}/>
  </>}
 </section>;
}
function MakeupReview({item,busy,save}){
 const [action,setAction]=useState("schedule");
 const [validation,setValidation]=useState("");
 const canComplete=item.state==="scheduled";
 function submit(e){
  e.preventDefault();setValidation("");
  const f=new FormData(e.currentTarget),body={action,requestId:item.requestId,version:item.version,note:f.get("note")};
  if(action==="schedule"){
   const start=sessionTime(f.get("startsAt"));
   if(!start){setValidation("Choose a valid future date and time.");return;}
   body.startsAt=start;body.minutes=Number(f.get("minutes"));
  }
  if(action==="complete"&&Date.parse(item.startsAt)+item.minutes*60000>Date.now()){setValidation("Wait until the scheduled session has ended.");return;}
  if(action==="complete"&&!window.confirm("Confirm that this learner attended the make-up session? This satisfies the live lesson requirement."))return;
  save(body);
 }
 return <form onSubmit={submit} className="space-y-3">
  <fieldset disabled={busy} className="space-y-3">
   <label className="block text-sm font-semibold">Action<select className={field} value={action} onChange={e=>setAction(e.target.value)}>
    <option value="schedule">{item.state==="scheduled"?"Reschedule":"Schedule make-up"}</option>
    {canComplete&&<option value="complete">Confirm attendance</option>}
    <option value="decline">Decline request</option>
   </select></label>
   {action==="schedule"&&<div className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm">Start ({Intl.DateTimeFormat().resolvedOptions().timeZone})<input className={field} required name="startsAt" type="datetime-local"/></label>
    <label className="text-sm">Duration in minutes<input className={field} required name="minutes" type="number" min={15} max={120} defaultValue={60}/></label>
   </div>}
   <label className="block text-sm">{action==="schedule"?"Joining instructions (arrange the classroom separately)":action==="complete"?"Attendance confirmation / evidence":"Reason for declining"}<textarea className={field} name="note" required maxLength={1000} rows={3}/></label>
   {validation&&<p role="alert" className="text-sm text-red-800">{validation}</p>}
   <button className="btn-primary">{action==="schedule"?"Save schedule":action==="complete"?"Confirm attendance":"Decline"}</button>
  </fieldset>
 </form>;
}
export function MakeupPanel({base,owner=false,sessions=[],lessonId}){
 const [page,setPage]=useState(null),[message,setMessage]=useState("");
 const {busy,error,run}=useAction();
 const offset=page?.offset??0;
 const missed=sessions.filter(s=>s.status==="completed"&&!s.attended&&!s.makeupState&&(!lessonId||s.lessonId===lessonId)&&!page?.items.some(r=>r.lessonId===s.lessonId));
 async function load(start){
  const data=await post(base,"/makeup",{action:"list",offset:start,...(lessonId?{lessonId}:{})});
  setPage({...data,offset:start});
 }
 function write(body){run(async()=>{setMessage("");await post(base,"/makeup",body);setMessage("Make-up request updated.");await load(0);});}
 function request(e){e.preventDefault();const f=new FormData(e.currentTarget);write({action:"request",lessonId:f.get("lessonId"),note:f.get("note")});}
 if(!owner&&!sessions.length)return null;
 return <section className={panel}>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-bold text-[#173472]">{owner?"Make-up requests":"Make-up sessions"}</h2>
   <button className="btn-secondary" disabled={busy} onClick={()=>run(()=>load(offset))}>{busy?"Loading…":page?"Refresh":"View requests"}</button>
  </div>
  <p className={muted}>{owner?<>Schedule an alternative session, arrange the classroom in <Link className="underline" href="/meetings">Meetings</Link> or separately, then confirm attendance after the scheduled end.</>:"Missed a completed live class? Request an alternative session. Your instructor must confirm attendance before the lesson can be completed."}</p>
  {message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  {!owner&&missed.length>0&&<form className="space-y-3" onSubmit={request}>
   <fieldset disabled={busy} className="space-y-3">
    <label className="block text-sm font-semibold">Missed class<select className={field} name="lessonId" required>{missed.map(s=><option value={s.lessonId} key={s.lessonId}>{s.title}</option>)}</select></label>
    <label className="block text-sm">Reason or availability<textarea className={field} name="note" required maxLength={1000} rows={3}/></label>
    <button className="btn-primary">Request make-up</button>
   </fieldset>
  </form>}
  {page&&!page.items.length&&<p className={muted}>No requests on this page.</p>}
  {page?.items.map(item=><article key={item.requestId+item.version} className="space-y-3 border-t border-slate-200 pt-3">
   <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold break-words">{item.title}{owner&&" · "+item.name}</h3><span className="capitalize text-sm font-semibold">{item.state}</span></div>
   <p className="text-sm whitespace-pre-wrap break-words">{item.reason}</p>
   {item.startsAt&&<p className={muted}>{new Date(item.startsAt).toLocaleString()} · {item.minutes} minutes</p>}
   {item.note&&<p className="text-sm whitespace-pre-wrap break-words"><strong>Instructor:</strong> {item.note}</p>}
   {owner&&["requested","scheduled"].includes(item.state)&&<MakeupReview item={item} busy={busy} save={write}/>}
  </article>)}
  {page&&<Pager offset={offset} more={page.more} step={10} busy={busy} load={start=>run(()=>load(start))}/>}
 </section>;
}

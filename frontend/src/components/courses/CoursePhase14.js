"use client";
import {useEffect,useRef,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";
const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6 space-y-4";
const field="w-full rounded-xl border border-[#ccd5e5] bg-white px-3 py-2 text-sm";
const muted="text-sm leading-6 text-[#576782]";
const post=(base,path,body,signal)=>courseRequest(base+"/"+path,{method:"POST",body,signal});
const states={not_submitted:"Not submitted",pending:"Awaiting administrator approval",approved:"Approved — ready to publish",rejected:"Changes requested",changes_required:"Draft changed — approval needed",suspended:"Suspended by administrator",unpublished:"Unpublished — approval needed"};
export function CourseApproval({base,version,disabled,publish,run}){
 const [refresh,setRefresh]=useState(0),[state,setState]=useState(null);
 const key=JSON.stringify([base,version,refresh]);
 useEffect(()=>{
  const ctrl=new AbortController();
  post(base,"moderation",{action:"status"},ctrl.signal).then(data=>{if(!ctrl.signal.aborted)setState({key,data});}).catch(e=>{if(!ctrl.signal.aborted)setState({key,error:e.message});});
  return()=>ctrl.abort();
 },[base,key]);
 const current=state?.key===key?state:null;
 const status=current?.data?.state;
 return <div className="mt-4 space-y-3 border-t pt-3">
  <h2 className="font-bold text-[#173472]">Publication approval</h2>
  <p className={muted}>{current?.error??states[status]??"Checking approval…"}</p>
  {current?.data?.note&&<p className="whitespace-pre-wrap break-words text-sm">{current.data.note}</p>}
  <div className="flex flex-wrap gap-2">
   {status==="approved"?<button className="btn-primary" disabled={disabled} onClick={publish}>Publish for free</button>:status&&status!=="suspended"&&status!=="pending"?<button className="btn-primary" disabled={disabled} onClick={()=>{if(window.confirm("Submit the saved draft and its current media for administrator review?"))void run(signal=>post(base,"moderation",{action:"submit"},signal),"Submitted for administrator review.");}}>Submit for approval</button>:null}
   <button type="button" className="btn-secondary" disabled={disabled} onClick={()=>setRefresh(v=>v+1)}>Refresh approval</button>
  </div>
  {status==="pending"&&<p className={muted}>You can continue editing, but changes invalidate this review. Submit the changed draft again.</p>}
  {status==="suspended"&&<p className={muted}>Publishing and new approval requests are blocked until an administrator restores this course.</p>}
 </div>;
}
function Metric({label,value,detail}){
 return <div className="min-w-0 space-y-1 rounded-xl border border-[#dbe2ee] p-3"><p className={muted}>{label}</p><p className="text-2xl font-extrabold text-[#173472]">{value}</p>{detail&&<p className="text-xs text-[#576782]">{detail}</p>}</div>;
}
const percent=(a,b)=>b?Math.round(100*a/b)+"%":"—";
const number=v=>v==null?"—":Number(v).toLocaleString();
export function CourseAnalytics({base}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function load(){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{setData(await post(base,"analytics",{}));}catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 return <section className={panel}>
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-extrabold text-[#173472]">Course analytics</h2><button className="btn-secondary" disabled={busy} onClick={load}>{busy?"Loading…":data?"Refresh analytics":"View analytics"}</button></div>
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  {data&&<>
   <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
    <Metric label="Enrolled learners" value={number(data.enrolled)} detail={number(data.new30)+" new in 30 days"}/>
    <Metric label="Completion rate" value={percent(data.completed,data.enrolled)} detail={number(data.completed)+" completed"}/>
    <Metric label="Active learners" value={number(data.active30)} detail="Last 30 days"/>
    <Metric label="Average progress" value={data.averageProgress==null?"—":number(data.averageProgress)+"%"} />
    <Metric label="Average grade" value={data.averageGrade==null?"—":number(data.averageGrade)+"%"} detail={number(data.graded)+" graded assessment results"}/>
    <Metric label="Assessment pass rate" value={percent(data.passed,data.graded)} detail={number(data.failed)+" not passed"}/>
    <Metric label="Video engagement" value={number(data.videoLearners)} detail={number(data.watchedMinutes)+" cumulative watched minutes"}/>
    <Metric label="Learner discussions" value={number(data.threads)} detail={number(data.replies)+" learner replies"}/>
    <Metric label="Ungraded results" value={number(data.ungraded)} detail="Includes work not started"/>
   </div>
   <p className={muted}>Includes currently eligible enrolled learners only. Active means a recent lesson open, video checkpoint or lesson completion. Video time is approximate watched coverage, not attendance.</p>
   <h3 className="font-bold text-[#173472]">Assessment performance</h3>
   {data.assessmentCount>50&&<p className={muted}>Showing the first 50 assessments by title. The summary above includes all assessment results; use the gradebook for more details.</p>}
   {!data.assessmentStats.length?<p className={muted}>No assessment results yet.</p>:<div className="space-y-2">{data.assessmentStats.map(a=><div key={a.activityId} className="rounded-xl border p-3"><p className="font-semibold break-words">{a.title}</p><p className={muted}>{a.graded} graded · {a.passed} passed · Average {a.average==null?"—":number(a.average)+"%"}</p>{a.graded>0&&<progress aria-label={a.title+" pass rate"} className="w-full accent-[#26469b]" max={a.graded} value={a.passed}/>}</div>)}</div>}
  </>}
 </section>;
}
const reasons={inappropriate_content:"Inappropriate content",misleading:"Misleading course information",harassment:"Harassment",copyright:"Copyright concern",safety:"Safety concern",other:"Other"};
export function ReportCourse({base}){
 const [open,setOpen]=useState(false),[reason,setReason]=useState("inappropriate_content"),[detail,setDetail]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const lock=useRef(false);
 async function report(e){
  e.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{await post(base,"report",{reason,detail:detail.trim()});setOpen(false);setDetail("");setMessage("Report received. The moderation team will review it.");}catch(err){setError(err.message);}finally{lock.current=false;setBusy(false);}
 }
 return <div className="space-y-2">
  <button type="button" className="btn-secondary" disabled={busy} onClick={()=>setOpen(v=>!v)}>{open?"Cancel":"Report course"}</button>
  {open&&<form className="space-y-2 rounded-xl border p-3" onSubmit={report}>
   <label className="block text-sm font-semibold">Reason<select className={field} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}>{Object.entries(reasons).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
   <label className="block text-sm font-semibold">Describe the concern<textarea className={field} rows={4} maxLength={2000} required disabled={busy} value={detail} onChange={e=>setDetail(e.target.value)}/></label>
   <p className={muted}>Your report goes to administrators, not the instructor.</p>
   <button className="btn-primary" disabled={busy||!detail.trim()}>{busy?"Sending…":"Submit report"}</button>
  </form>}
  {message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </div>;
}

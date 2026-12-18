"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import CourseVideoPreview from "./courses/CourseVideoPreview";
import {CourseThumbnail} from "./courses/CourseMarketplace";
const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6 space-y-4";
const field="w-full rounded-xl border border-[#ccd5e5] bg-white px-3 py-2 text-sm";
const muted="text-sm leading-6 text-[#576782]";
const states={pending:"Pending approval",approved:"Approved",rejected:"Changes requested",suspended:"Suspended",unpublished:"Unpublished",published:"Published"};
async function adminRequest(body,signal){
 const res=await fetch("/api/admin/course-moderation",{method:"POST",cache:"no-store",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:signal??AbortSignal.timeout(25000)});
 const data=await res.json();if(!res.ok||data.success!==true)throw Error(data.message??"Course moderation unavailable.");return data;
}
function useAdminData(body,refresh=0){
 const [state,setState]=useState(null);
 const key=JSON.stringify([body,refresh]);
 useEffect(()=>{
  if(!body)return;
  const ctrl=new AbortController();
  adminRequest(JSON.parse(body),ctrl.signal).then(data=>{if(!ctrl.signal.aborted)setState({key,data});}).catch(e=>{if(!ctrl.signal.aborted)setState({key,error:e.message});});
  return()=>ctrl.abort();
 },[body,key]);
 return state?.key===key?state:null;
}
function Load({state,retry}){
 return <p role={state?.error?"alert":"status"} className={state?.error?"text-sm text-red-800":muted}>{state?.error??"Loading…"} {state?.error&&<button className="btn-secondary" onClick={retry}>Retry</button>}</p>;
}
function Pages({offset,step,more,change}){
 return <div className="flex flex-wrap gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>change(Math.max(0,offset-step))}>Previous</button>}{more&&offset+step<=100000&&<button className="btn-secondary" onClick={()=>change(offset+step)}>Next</button>}</div>;
}
function Media({courseId,lessonId,media}){
 const [open,setOpen]=useState(false),[link,setLink]=useState(""),[error,setError]=useState("");
 const load=useCallback(signal=>adminRequest({action:"media",courseId,lessonId,mediaId:media.mediaId},signal),[courseId,lessonId,media.mediaId]);
 async function download(){
  try{setError("");const data=await load();const url=new URL(data.downloadUrl);if(data.kind!=="pdf"||url.protocol!=="https:")throw Error("File unavailable.");setLink(url.href);}catch(e){setError(e.message);}
 }
 return <div className="space-y-2 rounded-lg border p-3"><p className="font-semibold break-words">{media.title} · {media.kind} · {media.state}</p>
  {media.state==="ready"&&media.kind==="video"&&<><button className="btn-secondary" onClick={()=>setOpen(v=>!v)}>{open?"Close video":"Inspect video"}</button>{open&&<CourseVideoPreview accessLoader={load}/>}</>}
  {media.state==="ready"&&media.kind==="pdf"&&<><button className="btn-secondary" onClick={download}>Get private PDF link</button>{link&&<a href={link} target="_blank" rel="noopener noreferrer" className="ml-2 text-sm font-bold underline">Open PDF</a>}</>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </div>;
}
function Lesson({courseId,lessonId}){
 const [refresh,setRefresh]=useState(0);
 const state=useAdminData(JSON.stringify({action:"lesson",courseId,lessonId}),refresh);
 if(!state?.data)return <Load state={state} retry={()=>setRefresh(v=>v+1)}/>;
 const l=state.data;
 return <article className="space-y-3 rounded-xl border p-3">
  <h3 className="font-bold text-[#173472]">{l.title}</h3><p className="whitespace-pre-wrap break-words text-sm">{l.body||"No lesson notes."}</p>
  {l.activities.map(a=><div key={a.activity_id} className="space-y-1 rounded-lg border p-3"><p className="font-semibold">{a.title} · {a.kind}</p><p className={muted}>{a.instructions}</p>{a.criteria&&<p className={muted}>Criteria: {a.criteria}</p>}
   {a.questions?.map((q,i)=><div key={i} className="text-sm"><p>{i+1}. {q.prompt}</p><ul className="list-disc pl-5">{q.options.map((x,j)=><li key={j}>{x}{j===q.correct?" (correct)":""}</li>)}</ul></div>)}
  </div>)}
  {l.links.map((x,i)=><p key={i} className="break-all text-sm">{x.title}: {x.url}</p>)}
  {l.sessions.map((x,i)=><p key={i} className={muted}>Live session: {new Date(x.startsAt).toLocaleString()} · {x.minutes} minutes</p>)}
  {l.media.map(m=><Media key={m.mediaId} courseId={courseId} lessonId={lessonId} media={m}/>)}
 </article>;
}
function Decisions({course,onSaved}){
 const [note,setNote]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 const actions=course.state==="suspended"?["restore"]:course.state==="published"?["unpublish","suspend"]:course.state==="pending"&&course.reviewCurrent?["approve","reject","suspend"]:["suspend"];
 async function decide(action){
  if(lock.current||!note.trim()||!window.confirm("Confirm "+action+" for this course?"))return;
  lock.current=true;setBusy(true);setError("");
  try{await adminRequest({action,courseId:course.courseId,expectedState:course.state,fingerprint:course.fingerprint,note:note.trim()});setNote("");onSaved();}
  catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 return <div className="space-y-2 rounded-xl border p-3">
  <h3 className="font-bold">Course decision</h3>
  {course.state==="pending"&&!course.reviewCurrent&&<p className="text-sm text-amber-800">Draft changed since submission. The instructor must submit it again.</p>}
  <label className="block text-sm font-semibold">Decision reason (visible to instructor)<textarea className={field} rows={3} maxLength={2000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)}/></label>
  <div className="flex flex-wrap gap-2">{actions.map(a=><button key={a} disabled={busy||!note.trim()} className={a==="approve"||a==="restore"?"btn-primary":"btn-secondary"} onClick={()=>decide(a)}>{a[0].toUpperCase()+a.slice(1)}</button>)}</div>
  <p className={muted}>Approval permits the instructor to publish. Suspension removes access and blocks new approval requests. Restoring does not republish automatically. Active live classes must end first.</p>
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </div>;
}
function Report({courseId,report,onSaved}){
 const [note,setNote]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function decide(action){
  if(busy||!note.trim())return;setBusy(true);setError("");
  try{await adminRequest({action,courseId,reportId:report.reportId,note:note.trim()});onSaved();}catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <article className="space-y-2 rounded-xl border p-3"><p className="font-bold">{report.reason.replaceAll("_"," ")} · {report.state}</p><p className={muted}>{new Date(report.createdAt).toLocaleString()}</p><p className="whitespace-pre-wrap break-words text-sm">{report.detail}</p>
  {report.state==="pending"?<><label className="block text-sm font-semibold">Resolution reason<textarea rows={2} maxLength={2000} className={field} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label><div className="flex gap-2"><button className="btn-primary" disabled={busy||!note.trim()} onClick={()=>decide("resolve")}>Resolve</button><button className="btn-secondary" disabled={busy||!note.trim()} onClick={()=>decide("dismiss")}>Dismiss</button></div></>:<p className={muted}>{report.decisionNote}</p>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </article>;
}
function Records({courseId,kind,refresh,changed}){
 const [offset,setOffset]=useState(0),[retry,setRetry]=useState(0);
 const state=useAdminData(JSON.stringify({action:kind,courseId,offset}),refresh+retry);
 if(!state?.data)return <Load state={state} retry={()=>setRetry(v=>v+1)}/>;
 return <div className="space-y-2">{!state.data.items.length&&<p className={muted}>No {kind==="reports"?"reports":"history"} on this page.</p>}
  {state.data.items.map((x,i)=>kind==="reports"?<Report key={x.reportId} courseId={courseId} report={x} onSaved={changed}/>:<div key={i} className="border-b py-2"><p className="font-semibold text-sm">{x.action.replaceAll("_"," ")} · {new Date(x.at).toLocaleString()}</p><p className={muted}>Actor {x.actorId??"removed"} · {x.note}</p></div>)}
  <Pages offset={offset} step={20} more={state.data.more} change={setOffset}/></div>;
}
function Detail({courseId,back}){
 const [offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0),[lesson,setLesson]=useState(null),[tab,setTab]=useState("content"),[notice,setNotice]=useState("");
 const state=useAdminData(JSON.stringify({action:"detail",courseId,offset}),refresh);
 const reload=()=>{setRefresh(v=>v+1);};
 const saved=()=>{setNotice("Decision saved.");reload();};
 const c=state?.data;
 return <section className={panel}><div className="flex flex-wrap justify-between gap-2"><button className="btn-secondary" onClick={back}>← Course queue</button><button className="btn-secondary" onClick={reload}>Refresh</button></div>
  {notice&&<p role="status" className="text-emerald-800 text-sm">{notice}</p>}
  {!c?<Load state={state} retry={reload}/>:<>
   <CourseThumbnail value={c.marketplace?.thumbnail} title={c.title}/>
   <h2 className="text-2xl font-extrabold text-[#173472] break-words">{c.title}</h2>
   <p className={muted}>{c.tutor} · {c.subject} · {c.format} · {states[c.state]}</p><p className="whitespace-pre-wrap break-words text-sm">{c.description}</p>
   <p className={muted}>Manual passing grade: {c.manualPassPercent}%</p>
   <div className="flex flex-wrap gap-2">{[["content","Course content"],["reports","Reports"],["history","Decision history"]].map(([key,label])=><button key={key} className={tab===key?"btn-primary":"btn-secondary"} onClick={()=>setTab(key)}>{label}</button>)}</div>
   {tab==="content"&&<><div className="space-y-2"><h3 className="font-bold">Inspect lessons</h3>{c.lessons.map(l=><button key={l.lessonId} className="block w-full text-left rounded-lg border p-3 text-sm font-semibold" onClick={()=>setLesson(l.lessonId)}>{l.module} · {l.title}{c.marketplace?.previewLessonId===l.lessonId?" (free preview)":""}</button>)}</div>
   <Pages offset={offset} step={20} more={c.more} change={n=>{setOffset(n);setLesson(null);}}/>{lesson&&<Lesson key={lesson} courseId={courseId} lessonId={lesson}/>}</>}
   {tab==="reports"&&<Records courseId={courseId} kind="reports" refresh={refresh} changed={saved}/>}
   {tab==="history"&&<Records courseId={courseId} kind="history" refresh={refresh} changed={saved}/>}
   <Decisions key={c.fingerprint+":"+c.state} course={c} onSaved={saved}/>
  </>}
 </section>;
}
export default function AdminCourseModeration(){
 const [filter,setFilter]=useState("pending"),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0),[course,setCourse]=useState(null);
 const state=useAdminData(course?null:JSON.stringify({action:"list",filter,offset}),refresh);
 return <div className="space-y-4"><header className={panel}><h1 className="text-2xl font-extrabold text-[#173472]">Course moderation</h1><p className={muted}>Review submitted courses, investigate reports and manage publication access.</p></header>
  {course?<Detail key={course} courseId={course} back={()=>{setCourse(null);setRefresh(v=>v+1);}}/>:<section className={panel}>
   <div className="flex flex-wrap gap-2"><label className="flex-1 text-sm font-semibold">Filter<select className={field} value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0);}}>{[["pending","Pending approval"],["published","Published"],["reported","Reported"],["suspended","Suspended"],["all","All reviewed courses"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><button className="btn-secondary self-end" onClick={()=>setRefresh(v=>v+1)}>Refresh</button></div>
   {!state?.data?<Load state={state} retry={()=>setRefresh(v=>v+1)}/>:<>{!state.data.items.length&&<p className={muted}>No courses match this filter.</p>}{state.data.items.map(c=><button key={c.courseId} onClick={()=>setCourse(c.courseId)} className="w-full space-y-1 rounded-xl border p-3 text-left hover:bg-slate-50"><p className="font-bold text-[#173472] break-words">{c.title}</p><p className={muted}>{c.tutor} · {c.subject}</p><p className="text-sm font-semibold">{states[c.state]} · {c.openReports} open reports</p></button>)}<Pages offset={offset} step={12} more={state.data.more} change={setOffset}/></>}
  </section>}
 </div>;
}

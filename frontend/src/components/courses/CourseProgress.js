"use client";
import {useState} from "react";
import Link from "next/link";
import {courseRequest} from "@/lib/coursesClient";
import {saveCertificate} from "@/lib/courseCertificate.mjs";

const panel="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4";
const title="text-xl font-extrabold text-[#173472]";
const muted="text-sm leading-6 text-slate-600";
const post=(path,body)=>courseRequest(path,{method:"POST",body});

export function ProgressBar({value}){
  if(!value)return null;
  return <div className="space-y-1">
    <div className="flex items-center justify-between gap-3 text-sm font-semibold text-[#173472]">
      <span>{value.done} of {value.total} lessons complete</span><span>{value.percent}%</span>
    </div>
    <progress className="block h-2.5 w-full overflow-hidden rounded-full accent-[#26469b]" aria-label="Course progress" max={100} value={value.percent}/>
  </div>;
}
export function CompleteLesson({base,lessonId,progress,changed}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[pending,setPending]=useState([]);
  const done=progress?.completed.includes(lessonId)&&(progress.percent<100||progress.awarded);
  async function complete(){
    setBusy(true);setError("");setPending([]);
    try{
      const result=await post(base+"/complete",{lessonId});
      if(result.pending)setPending(result.pending);
      else changed(result.progress);
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section className="space-y-3 rounded-xl bg-[#f2f5fc] p-4">
    <ProgressBar value={progress}/>
    {done?<p className="font-bold text-emerald-800" role="status">{progress.percent===100?"Course complete!":"✓ Lesson complete"}</p>:<>
      <p className={muted}>Finish the lesson, pass its quizzes and meet the grading requirements for each assignment or project.</p>
      <button className="btn-primary" disabled={busy} onClick={complete}>{busy?"Checking…":pending.length?"Check again and complete":"Mark lesson complete"}</button>
      {pending.length>0&&<ul role="status" className="list-inside list-disc text-sm">{pending.map(item=><li key={item.activityId??item.kind}>{item.kind==="live"?item.title:(item.kind==="quiz"?"Pass the quiz · ":(item.passPercent?"Meet the "+item.passPercent+"% passing requirement · ":"A final grade is needed for · "))+item.title}</li>)}</ul>}
    </>}
    {progress?.percent===100&&progress.awarded&&<Link href="/courses/learning#certificates" className="btn-primary">View my certificates</Link>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
function Award({cert,update,busy}){
  const [notice,setNotice]=useState("");
  const url=()=>window.location.origin+"/verify-course/"+cert.id;
  async function copy(){
    try{await navigator.clipboard.writeText(url());setNotice("Verification link copied.");}
    catch{setNotice(url());}
  }
  return <article className="space-y-3 rounded-xl border border-slate-200 border-t-4 border-t-[#ecc01b] p-4">
    <p className="text-sm font-bold text-[#26469b]">TuLinkUp · Certificate of completion</p>
    <h3 className="break-words text-lg font-bold">{cert.title}</h3>
    <p className="break-words">{cert.name} · {new Date(cert.issuedAt).toLocaleDateString("en-CA",{dateStyle:"long",timeZone:"UTC"})}</p>
    <p className={muted+" break-all"}>Certificate ID · {cert.id}</p>
    <p className={muted}>{cert.shared?"Anyone with the link can verify your name, course title, issue date and ID.":"Private. Your PDF includes a link that works only when you enable verification."}</p>
    <div className="flex flex-wrap gap-2">
      <button className="btn-primary" onClick={()=>saveCertificate(cert,url()).catch(()=>setNotice("Unable to download PDF. Please retry."))}>Download PDF</button>
      <button disabled={busy} className="btn-secondary" onClick={()=>{
        if(!cert.shared&&!window.confirm("Allow anyone with the link to see your name, course title, issue date and certificate ID?"))return;
        setNotice("");update({certificateId:cert.id,shared:!cert.shared});
      }}>{cert.shared?"Make private":"Enable verification"}</button>
      {cert.shared&&<button className="btn-secondary" onClick={copy}>Copy verification link</button>}
    </div>
    {notice&&<p role="status" className="break-all text-sm">{notice}</p>}
  </article>;
}
export function ProgressPanel({base}){
  const tutor=Boolean(base),step=tutor?12:6;
  const [page,setPage]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const offset=page?.offset??0;
  async function load(start,changes={}){
    setBusy(true);setError("");
    try{const data=await post(tutor?base+"/progress":"/certificates",{offset:start,...changes});setPage({...data,offset:start});}
    catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section id={tutor?"learner-progress":"certificates"} className={panel+" scroll-mt-28"}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className={title}>{tutor?"Learner progress":"My certificates"}</h2>
      <button className="btn-secondary" disabled={busy} onClick={()=>load(offset)}>{busy?"Loading…":page?"Refresh":tutor?"View progress":"Show certificates"}</button>
    </div>
    {!page&&!tutor&&<p className={muted}>Complete every lesson to earn a certificate. Verification is private by default.</p>}
    {error&&<p role="alert">{error}</p>}
    {page&&!page.items.length&&<p className={muted}>{tutor?"No learners to show.":"No certificates on this page yet."}</p>}
    {page?.items.map(item=>tutor?<div className="space-y-2 border-t border-slate-200 pt-3" key={item.name+item.enrolledAt}>
      <h3 className="break-words font-bold">{item.name}</h3><ProgressBar value={item.progress}/>
    </div>:<Award key={item.id} cert={item} busy={busy} update={changes=>load(offset,changes)}/>)}
    {page&&(offset>0||page.more)&&<div className="flex justify-between">
      <button className="btn-secondary" disabled={busy||!offset} onClick={()=>load(offset-step)}>Previous</button>
      <button className="btn-secondary" disabled={busy||!page.more} onClick={()=>load(offset+step)}>Next</button>
    </div>}
  </section>;
}

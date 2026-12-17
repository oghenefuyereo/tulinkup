"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";

const field="mt-1 block w-full rounded-xl border border-slate-300 bg-white p-3 text-base font-normal text-slate-900";
const note="text-sm leading-6 text-slate-600";
const audiences={followers:"Followers",community:"Community",only_me:"Only me"};
const send=body=>courseRequest("/portfolio",{method:"POST",body});

function Project({item,refresh}){
  const [mode,setMode]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [audience,setAudience]=useState("followers");
  const shared=Boolean(item.audience);
  const saved=Boolean(item.version);
  function open(value){setMode(value);setError("");}
  async function act(action,fields={}){
    if(lock.current)return;
    if(action==="withdraw"&&!window.confirm("Delete the linked Community post, including any edits made in the feed? Your private project will stay saved."))return;
    if(action==="remove"&&!window.confirm("Remove this project from your portfolio? Your course submission will stay private and unchanged."))return;
    lock.current=true;setBusy(true);setError("");
    try{
      await send({action,submissionId:item.submissionId,version:item.version,...fields});
      refresh({save:"Project saved privately.",share:"Project shared in the Learning Feed.",withdraw:"Community post removed. Your project is private.",remove:"Project removed from your portfolio."}[action]);
    }catch(e){
      setError(e.status===409?"This project changed. Refresh the portfolio before trying again.":e.status===400?"Check your title, description and public HTTPS link.":e.message);
    }finally{lock.current=false;setBusy(false);}
  }
  function submit(e){
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    void act("save",{title:form.get("title"),summary:form.get("summary"),url:form.get("url").trim()||null});
  }
  return <article className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-bold uppercase tracking-wide text-[#26469b]">{item.kind==="final_project"?"Final project":"Course project"}</span>
      <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#173472]">{shared?"Feed · "+audiences[item.audience]:saved?"Private":"Graded"}</span>
    </div>
    <div className="break-words"><h3 className="text-lg font-extrabold text-[#173472]">{item.title}</h3>
      {item.published?<Link className="text-sm text-[#26469b] underline" href={"/courses/"+item.courseId}>{item.courseTitle}</Link>:<p className={note}>{item.courseTitle} · Course unavailable</p>}
    </div>
    {mode==="edit"?<form className="space-y-3" onSubmit={submit}>
      <label className="block text-sm font-semibold">Project title<input name="title" className={field} required maxLength={140} defaultValue={item.title.slice(0,140)}/></label>
      <label className="block text-sm font-semibold">What did you build?<textarea name="summary" className={field} rows={4} required maxLength={1500} defaultValue={item.summary||""} placeholder="Describe your goal, your process and the result."/></label>
      <label className="block text-sm font-semibold">Public project link (optional)<input name="url" type="url" pattern="https://.*" className={field} maxLength={2048} defaultValue={item.url||""} placeholder="https://…"/></label>
      <p className={note}>Use a public demo or portfolio link. Keep private file links, access tokens and personal details out of your description.</p>
      <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy}>Save privately</button><button type="button" className="btn-secondary" disabled={busy} onClick={()=>open("")}>Cancel</button></div>
    </form>:<>
      {item.summary&&<p className="whitespace-pre-wrap break-words text-sm leading-6">{item.summary}</p>}
      {item.url&&<a className="block break-all text-sm font-semibold text-[#26469b] underline" href={item.url} target="_blank" rel="noopener noreferrer nofollow ugc">{item.url} ↗</a>}
      {mode==="share"?<div className="space-y-3 rounded-xl bg-blue-50 p-4">
        <h4 className="font-bold text-[#173472]">Share in the Learning Feed</h4>
        <p className={note}>The post includes the title and description above, the course name and link{item.url?" and your project link":""}. It excludes your submission, grades, feedback and certificate. Your Community privacy settings still apply.</p>
        <label className="block text-sm font-semibold">Audience<select className={field} value={audience} disabled={busy} onChange={e=>setAudience(e.target.value)}>
          <option value="followers">Followers</option><option value="community">Community</option>
        </select></label>
        <div className="flex flex-wrap gap-2"><button disabled={busy} className="btn-primary" onClick={()=>act("share",{audience})}>Share with {audiences[audience]}</button>
          <button disabled={busy} className="btn-secondary" onClick={()=>open("")}>Cancel</button></div>
      </div>:shared?<div className="space-y-2">
        <p className={note}>Feed edits are separate. Withdraw the post before editing this private copy.</p>
        <button className="btn-secondary" disabled={busy} onClick={()=>act("withdraw")}>Withdraw post</button>
      </div>:<div className="flex flex-wrap gap-2">
        {saved&&item.published&&<button className="btn-primary" disabled={busy} onClick={()=>open("share")}>Preview sharing</button>}
        <button className={saved?"btn-secondary":"btn-primary"} disabled={busy} onClick={()=>open("edit")}>{saved?"Edit":"Add to portfolio"}</button>
        {saved&&<button className="btn-secondary" disabled={busy} onClick={()=>act("remove")}>Remove</button>}
      </div>}
    </>}
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  </article>;
}

export default function CoursePortfolio(){
  const [view,setView]=useState("saved");
  const [offset,setOffset]=useState(0);
  const [revision,reload]=useState(0);
  const [result,setResult]=useState(null);
  const [message,setMessage]=useState("");
  const key=[view,offset,revision].join("-");
  useEffect(()=>{
    const controller=new AbortController();
    courseRequest("/portfolio",{method:"POST",body:{action:view,offset},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])})
      .then(data=>{if(!controller.signal.aborted)setResult({key,data});})
      .catch(e=>{if(!controller.signal.aborted)setResult({key,error:e.message});});
    return ()=>controller.abort();
  },[key,view,offset]);
  const current=result?.key===key?result:null;
  function change(next,start=0,notice=""){
    setView(next);setOffset(start);setMessage(notice);reload(n=>n+1);
  }
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-extrabold text-[#173472]">My portfolio</h2>
      <button className="btn-secondary" onClick={()=>change(view,offset)}>Refresh</button>
    </div>
    <p className={note}>Save a project after your tutor grades it. Only you can see this collection. You choose which projects to share.</p>
    <div className="flex flex-wrap gap-2">{[["saved","My projects"],["available","Add graded projects"]].map(([id,label])=>
      <button key={id} aria-pressed={view===id} className={view===id?"btn-primary":"btn-secondary"} onClick={()=>change(id)}>{label}</button>)}</div>
    {message&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{message}</p>}
    {!current&&<p role="status">Loading projects…</p>}
    {current?.error&&<p role="alert" className="text-red-800">{current.error}</p>}
    {current?.data?.items.length===0&&<p className={note}>{offset?"No more projects.":view==="saved"?"Choose Add graded projects to create your first portfolio entry.":"No new graded projects from published courses yet."}</p>}
    {current?.data?.items.map(item=><Project key={item.submissionId} item={item} refresh={notice=>change("saved",view==="saved"?offset:0,notice)}/>)}
    <div className="flex flex-wrap gap-2">
      {offset>0&&<button className="btn-secondary" onClick={()=>change(view,offset-10)}>Previous</button>}
      {current?.data?.hasMore&&<button className="btn-secondary" onClick={()=>change(view,offset+10)}>Next</button>}
    </div>
  </section>;
}

"use client";
import {useRef,useState} from "react";
import {courseRequest,uploadCoursePdf} from "@/lib/coursesClient";

const field="block mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 font-normal";
const button="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-[#26469b] disabled:opacity-50";
const caption="text-sm leading-6 text-slate-600";
const states={submitted:"Awaiting review",revise:"Revision requested",graded:"Graded"};

function Submit({send,busy}){
  const [pdf,setPdf]=useState(false);
  const id=useRef(null);
  function submit(event){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    id.current??=crypto.randomUUID();
    send(id.current,pdf?data.get("file"):data.get("response"));
  }
  return <form onSubmit={submit} onChange={()=>{id.current=null;}} className="space-y-3">
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <legend className="font-bold">Submit your work</legend>
      <div className="flex gap-4 text-sm">
        <label><input type="radio" name="mode" checked={!pdf} onChange={()=>setPdf(false)}/> Write a response</label>
        <label><input type="radio" name="mode" checked={pdf} onChange={()=>setPdf(true)}/> Upload PDF</label>
      </div>
      {pdf?<label className="block text-sm">PDF up to 3 MiB<input required type="file" accept=".pdf,application/pdf" className={field} name="file"/></label>:
        <label className="block text-sm">Your response<textarea className={field} rows={5} required maxLength={6000} name="response"/></label>}
      <p className={caption}>Your tutor can review this work privately. You can submit again if they request changes or your grade is below the required passing score.</p>
      <button className="btn-primary">Submit work</button>
    </fieldset>
  </form>;
}
function Review({item,busy,save}){
  const [revise,setRevise]=useState(false);
  function submit(event){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    if(!window.confirm(revise?"Send feedback and allow a new attempt?":"Send this final grade and feedback?"))return;
    save({submissionId:item.submissionId,feedback:data.get("feedback"),...(revise?{action:"revise"}:{action:"grade",marks:Number(data.get("marks"))})});
  }
  return <form onSubmit={submit}>
    <fieldset disabled={busy} className="space-y-3 text-sm">
      <legend className="font-semibold">Review submission</legend>
      {!item.retired&&<label className="block"><input type="checkbox" checked={revise} onChange={e=>setRevise(e.target.checked)}/> Request a revision before grading</label>}
      {!revise&&<label className="block">Marks out of {item.points}<input type="number" name="marks" min={0} max={item.points} step={1} required className={field}/></label>}
      <label className="block">Private feedback<textarea name="feedback" required maxLength={2000} rows={3} className={field}/></label>
      <button className="btn-primary">{revise?"Request revision":"Send final grade"}</button>
    </fieldset>
  </form>;
}
export default function CourseWork({base,owner,activity}){
  const [page,setPage]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const lock=useRef(false);
  const path=base+"/work";
  const post=body=>courseRequest(path,{method:"POST",body});
  const action=page?.action??(owner?"pending":"list");
  const offset=page?.offset??0;
  async function perform(fn){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");setMessage("");
    try{await fn();}catch(err){setError(err.message);}finally{lock.current=false;setBusy(false);}
  }
  async function load(filter=action,start=offset){
    const data=await post({action:filter,offset:start,...(activity?{activityId:activity.activityId}:{})});
    setPage({...data,action:filter,offset:start});
  }
  function write(fn,notice){
    return perform(async()=>{
      await fn();setMessage(notice);setPage(null);await load(action,0);
    });
  }
  function send(submissionId,value){
    return write(()=>{
      if(typeof value==="string"){
        if(!value.trim())throw new Error("Write a response before submitting.");
        return post({action:"submit",activityId:activity.activityId,submissionId,response:value});
      }
      if(!value?.size||value.size>3145728)throw new Error("Choose a PDF up to 3 MiB.");
      return uploadCoursePdf(path+"/"+activity.activityId+"/"+submissionId+"/pdf",value);
    },"Work submitted for review.");
  }
  function download(submissionId){
    return perform(async()=>{
      const data=await post({action:"download",submissionId});
      window.location.assign(data.downloadUrl);
    });
  }
  const canSend=activity&&!owner&&page&&offset===0&&(!page.items.length||(page.items[0].state==="revise"||page.items[0].canResubmit===true));
  return <section className="min-w-0 space-y-4 rounded-xl border border-[#dbe2ee] bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-[#173472]">{owner?"Review submissions":"My submissions and feedback"}</h3>
      <button className={button} disabled={busy} onClick={()=>perform(()=>load())}>{busy?"Working…":page?"Refresh":owner?"View pending":activity?"Open submission":"View my work"}</button>
    </div>
    {message&&<p role="status" className="text-sm font-semibold text-emerald-800">{message}</p>}
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
    {page&&owner&&<div className="flex gap-2">{["pending","list"].map(f=><button key={f} className={button+" aria-pressed:bg-blue-50"} aria-pressed={action===f} disabled={busy} onClick={()=>perform(()=>load(f,0))}>{f==="pending"?"Awaiting review":"All submissions"}</button>)}</div>}
    {page&&!page.items.length&&!canSend&&<p className={caption}>{action==="pending"?"No work waiting for review.":"No submissions on this page."}</p>}
    {page?.items.map(item=><article key={item.submissionId} className="space-y-3 border-t border-slate-200 pt-4">
      <p className={caption}>{item.name&&item.name+" · "}Attempt {item.attempt} · {new Date(item.submittedAt).toLocaleString()}</p>
      <h4 className="break-words font-bold">{item.title}{item.retired?" (previous version)":""}</h4>
      <p className="font-bold text-[#26469b]">{states[item.state]}{item.state==="graded"?" · "+item.marks+" / "+item.points:""}</p>
      {!activity&&<details><summary className="cursor-pointer text-sm">Task and criteria</summary><p className="whitespace-pre-wrap break-words">{item.instructions}{"\n"}{item.criteria}</p></details>}
      {item.pdf?<button className={button} disabled={busy} onClick={()=>download(item.submissionId)}>Download submitted PDF</button>:<p className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3">{item.response}</p>}
      {!owner&&item.state==="graded"&&["project","final_project"].includes(item.kind)&&<p className={caption}>Add this project from Courses → My portfolio → Add graded projects.</p>}
      {item.feedback&&<div className="rounded-xl bg-blue-50 p-3"><strong>Tutor feedback</strong><p className="whitespace-pre-wrap break-words">{item.feedback}</p></div>}
      {owner&&item.state==="submitted"&&<Review item={item} busy={busy} save={body=>write(()=>post(body),"Review saved.")}/>}
    </article>)}
    {canSend&&<Submit send={send} busy={busy}/>}
    {page&&(offset>0||page.more)&&<div className="flex gap-2">
      <button className={button} disabled={busy||offset===0} onClick={()=>perform(()=>load(action,offset-10))}>Previous</button>
      <button className={button} disabled={busy||!page.more} onClick={()=>perform(()=>load(action,offset+10))}>Next</button>
    </div>}
  </section>;
}

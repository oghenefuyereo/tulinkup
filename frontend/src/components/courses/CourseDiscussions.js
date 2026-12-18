"use client";
import {useEffect,useRef,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";
const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6 space-y-4";
const field="w-full min-w-0 rounded-lg border border-[#ccd5e5] px-3 py-2 text-sm";
const muted="text-sm text-[#576782]";
const date=v=>new Date(v).toLocaleString();
const topicLabel=t=>t.lessonTitle?(t.formerLesson?"Former lesson: ":"Lesson: ")+t.lessonTitle:"General discussion";
function useDiscussion(path,body,refresh){
 const [state,setState]=useState(null);
 const key=JSON.stringify([path,body,refresh]);
 useEffect(()=>{
  if(!body)return;
  const controller=new AbortController();
  courseRequest(path,{method:"POST",body:JSON.parse(body),signal:controller.signal})
   .then(data=>{if(!controller.signal.aborted)setState({key,data});})
   .catch(err=>{if(!controller.signal.aborted)setState({key,error:err.message});});
  return()=>controller.abort();
 },[path,body,key]);
 return state?.key===key?state:null;
}
function Author({item}){
 return <div className="flex flex-wrap items-center gap-2 text-xs text-[#576782]">
   <span className="font-semibold break-words">{item.author}</span>
   {item.instructor&&<span className="rounded-full bg-[#edf1fa] px-2 py-0.5 font-bold text-[#173472]">Instructor</span>}
   <time>{date(item.createdAt)}</time>
 </div>;
}
function Flags({item}){
 return <div className="flex flex-wrap gap-2 text-xs font-semibold">
  {item.pinned&&<span className="rounded-full bg-[#edf1fa] px-2 py-1 text-[#173472]">Pinned</span>}
  {item.resolved&&<span className="rounded-full bg-emerald-50 px-2 py-1 text-emerald-800">Accepted answer</span>}
 </div>;
}
function Pagination({offset,step,more,busy,change}){
 if(!offset&&!more)return null;
 return <div className="flex flex-wrap justify-between gap-2">
  <button type="button" className="btn-secondary" disabled={busy||offset===0} onClick={()=>change(Math.max(0,offset-step))}>Previous</button>
  <button type="button" className="btn-secondary" disabled={busy||!more||offset+step>100000} onClick={()=>change(offset+step)}>Next</button>
 </div>;
}
function LoadState({state,retry}){
 if(state?.error)return <p role="alert" className="text-sm text-red-800">{state.error} <button type="button" className="font-bold underline" onClick={retry}>Retry</button></p>;
 return <p role="status" className={muted}>Loading discussions…</p>;
}
function DiscussionBoard({base,lessonId,lessons}){
 const path=base+"/discussion";
 const [filter,setFilter]=useState(lessonId??"all"),[offset,setOffset]=useState(0),[selected,setSelected]=useState(null),[replyOffset,setReplyOffset]=useState(0);
 const [refresh,setRefresh]=useState(0),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[error,setError]=useState("");
 const [creating,setCreating]=useState(false),[title,setTitle]=useState(""),[body,setBody]=useState(""),[topicLesson,setTopicLesson]=useState(lessonId??"");
 const [reply,setReply]=useState("");
 const createRequest=useRef(null),replyRequest=useRef(null),locked=useRef(false);
 const reload=()=>setRefresh(v=>v+1);
 const listPayload=selected?null:JSON.stringify({action:"list",offset,filter:filter==="all"||filter==="general"?filter:"lesson",...(!["all","general"].includes(filter)?{lessonId:filter}:{})});
 const detailPayload=selected?JSON.stringify({action:"detail",threadId:selected,offset:replyOffset}):null;
 const list=useDiscussion(path,listPayload,refresh),detail=useDiscussion(path,detailPayload,refresh);
 async function save(payload,finished,notice=""){
  if(locked.current)return;
  locked.current=true;setBusy(true);setError("");setMessage("");
  try{const result=await courseRequest(path,{method:"POST",body:payload});finished?.(result);setMessage(notice);reload();}
  catch(e){setError(e.message);}
  finally{locked.current=false;setBusy(false);}
 }
 function open(id){
  setSelected(id);setReplyOffset(0);setCreating(false);setReply("");setError("");setMessage("");replyRequest.current=null;
 }
 function back(){setSelected(null);setReplyOffset(0);setError("");setMessage("");setReply("");replyRequest.current=null;}
 function create(e){
  e.preventDefault();
  const values={title:title.trim(),body:body.trim(),...(topicLesson?{lessonId:topicLesson}:{})};
  const signature=JSON.stringify(values);
  if(createRequest.current?.signature!==signature)createRequest.current={signature,id:crypto.randomUUID()};
  save({action:"create",threadId:createRequest.current.id,...values},result=>{
   createRequest.current=null;setTitle("");setBody("");setOffset(0);open(result.threadId);
  },"Discussion posted.");
 }
 function respond(e){
  e.preventDefault();const signature=JSON.stringify([selected,reply.trim()]);
  if(replyRequest.current?.signature!==signature)replyRequest.current={signature,id:crypto.randomUUID()};
  save({action:"reply",threadId:selected,replyId:replyRequest.current.id,body:reply.trim()},()=>{replyRequest.current=null;setReply("");setReplyOffset(0);},"Reply posted.");
 }
 function remove(payload,finished){
  if(window.confirm(payload.action==="remove_thread"?"Remove this discussion and hide all of its replies?":"Remove this reply?"))save(payload,finished,"Removed.");
 }
 const thread=detail?.data?.thread;
 return <div className="space-y-4">
  {selected?<>
   <div className="flex flex-wrap justify-between gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={back}>← Back to discussions</button>
    <button type="button" className="btn-secondary" disabled={busy} onClick={reload}>Refresh</button></div>
   {!thread?<LoadState state={detail} retry={reload}/>:<>
    <article className="space-y-3 rounded-xl border border-[#dbe2ee] p-4">
     <p className={muted}>{topicLabel(thread)}</p><Flags item={thread}/>
     <h3 className="text-lg font-extrabold break-words text-[#173472]">{thread.title}</h3>
     <Author item={thread}/><p className="whitespace-pre-wrap break-words text-sm leading-6">{thread.body}</p>
     <div className="flex flex-wrap gap-2">
      {thread.canPin&&<button type="button" disabled={busy} className="btn-secondary" onClick={()=>save({action:"pin",threadId:selected,pinned:!thread.pinned},null,thread.pinned?"Discussion unpinned.":"Discussion pinned.")}>{thread.pinned?"Unpin discussion":"Pin discussion"}</button>}
      {thread.canRemove&&<button type="button" disabled={busy} className="btn-secondary" onClick={()=>remove({action:"remove_thread",threadId:selected},()=>{setOffset(0);back();})}>Remove discussion</button>}
     </div>
    </article>
    <h4 className="font-bold text-[#173472]">Replies</h4>
    {!detail.data.replies.length&&<p className={muted}>No replies on this page.</p>}
    {detail.data.replies.map(r=><article key={r.id} className={"space-y-2 rounded-xl border p-3 "+(r.accepted?"border-emerald-400 bg-emerald-50":"border-[#dbe2ee]")}>
     {r.accepted&&<p className="text-sm font-bold text-emerald-800">✓ Accepted answer</p>}
     <Author item={r}/><p className="whitespace-pre-wrap break-words text-sm leading-6">{r.body}</p>
     <div className="flex flex-wrap gap-2">
      {thread.canAccept&&<button type="button" className="btn-secondary" disabled={busy} onClick={()=>save({action:"accept",threadId:selected,replyId:r.id,accepted:!r.accepted},()=>setReplyOffset(0),r.accepted?"Accepted answer cleared.":"Answer accepted.")}>{r.accepted?"Unaccept answer":"Accept answer"}</button>}
      {r.canRemove&&<button type="button" className="btn-secondary" disabled={busy} onClick={()=>remove({action:"remove_reply",threadId:selected,replyId:r.id},()=>setReplyOffset(0))}>Remove reply</button>}
     </div>
    </article>)}
    <Pagination offset={replyOffset} step={25} more={detail.data.more} busy={busy} change={setReplyOffset}/>
    <form className="space-y-2" onSubmit={respond}>
     <label className="block text-sm font-semibold">Your reply<textarea className={field} rows={4} maxLength={4000} required disabled={busy} value={reply} onChange={e=>setReply(e.target.value)}/></label>
     <button className="btn-primary" disabled={busy||!reply.trim()}>{busy?"Saving…":"Post reply"}</button>
    </form>
   </>}
  </>:<>
   <div className="flex flex-wrap items-end justify-between gap-2">
    {!lessonId&&<label className="text-sm font-semibold flex-1 min-w-0">Show discussions<select className={field} value={filter} disabled={busy} onChange={e=>{setFilter(e.target.value);setOffset(0);setTopicLesson(["all","general"].includes(e.target.value)?"":e.target.value);}}>
     <option value="all">All discussions</option><option value="general">General discussions</option>{lessons.map(l=><option key={l.lessonId} value={l.lessonId}>{l.title}</option>)}
    </select></label>}
    <button type="button" className="btn-secondary" disabled={busy} onClick={reload}>Refresh</button>
    <button type="button" className="btn-primary" disabled={busy} onClick={()=>setCreating(v=>!v)}>{creating?"Cancel":lessonId?"Ask a lesson question":"New discussion"}</button>
   </div>
   {creating&&<form className="space-y-3 rounded-xl border border-[#dbe2ee] p-3" onSubmit={create}>
    {!lessonId&&<label className="block text-sm font-semibold">Topic location<select className={field} value={topicLesson} disabled={busy} onChange={e=>setTopicLesson(e.target.value)}><option value="">General discussion</option>
     {lessons.map(l=><option key={l.lessonId} value={l.lessonId}>{l.title}</option>)}
    </select></label>}
    <label className="block text-sm font-semibold">Title<input className={field} required maxLength={150} disabled={busy} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label className="block text-sm font-semibold">Question or discussion<textarea className={field} rows={4} required maxLength={4000} disabled={busy} value={body} onChange={e=>setBody(e.target.value)}/></label>
    <button className="btn-primary" disabled={busy||!title.trim()||!body.trim()}>{busy?"Posting…":"Post discussion"}</button>
   </form>}
   {!list?.data?<LoadState state={list} retry={reload}/>:<>
    {!list.data.threads.length&&<p className={muted}>No discussions here yet. Start a discussion or ask a question.</p>}
    {list.data.threads.map(t=><article key={t.id} className="space-y-2 rounded-xl border border-[#dbe2ee] p-3">
     <div className="flex flex-wrap justify-between gap-2"><p className={muted}>{topicLabel(t)}</p><Flags item={t}/></div>
     <button type="button" disabled={busy} onClick={()=>open(t.id)} className="text-left font-bold text-[#26469b] hover:underline break-words">{t.title}</button>
     <Author item={t}/>
     <p className="break-words whitespace-pre-wrap text-sm">{t.preview}</p>
     <button type="button" disabled={busy} onClick={()=>open(t.id)} className="text-xs font-semibold text-[#26469b] underline">{t.replyCount} {t.replyCount===1?"reply":"replies"} · Open discussion</button>
    </article>)}
    <Pagination offset={offset} step={10} more={list.data.more} busy={busy} change={setOffset}/>
   </>}
  </>}
  {message&&<p role="status" className="text-sm text-emerald-800">{message}</p>}
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </div>;
}
export default function CourseDiscussions({base,lessonId=null,lessons=[]}){
 const [open,setOpen]=useState(false);
 return <section className={panel} aria-label={lessonId?"Lesson questions":"Course discussions"}>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-extrabold text-[#173472]">{lessonId?"Lesson questions":"Course discussions"}</h2>
   {!open&&<button type="button" className="btn-primary" onClick={()=>setOpen(true)}>{lessonId?"Open lesson questions":"Open discussions"}</button>}
  </div>
  {open?<DiscussionBoard base={base} lessonId={lessonId} lessons={lessons}/>:<p className={muted}>Ask questions and discuss the course with enrolled learners and the instructor.</p>}
 </section>;
}

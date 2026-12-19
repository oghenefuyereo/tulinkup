"use client";
import {useEffect,useState} from "react";
import {reviewAction} from "./reviews/reviewApi";
const button="rounded-lg border border-[#dbe2ed] px-3 py-2 text-sm font-semibold text-[#26469b] disabled:opacity-50";
function ModerationItem({review,onDone}){
 const [note,setNote]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function moderate(action){
  setBusy(true);setError("");
  try{await reviewAction({action,reviewId:review.id,text:note});onDone();}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <article className="space-y-3 rounded-xl border border-[#dbe2ed] bg-white p-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{review.tutor} · {review.rating}/5</h2><span className="text-sm font-semibold">{review.hidden?"Hidden":"Published"} · {review.report_count} open reports</span></div>
  <p className="text-xs text-[#68758c]">{review.session_type==="group"?"Group live class":"One-on-one tutoring"} · {new Date(review.created_at).toLocaleDateString("en-CA")}</p>
  {review.comment?.trim()?<p className="whitespace-pre-wrap break-words">{review.comment}</p>:<p className="text-sm text-[#68758c]">Star rating only</p>}
  {review.reply&&<div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold text-sm">Tutor response</p><p className="whitespace-pre-wrap break-words text-sm">{review.reply}</p></div>}
  {review.reasons?.length>0&&<div className="rounded-lg bg-amber-50 p-3 text-sm"><p className="font-semibold">Open report reasons (up to 10)</p><ul className="list-disc pl-5">{review.reasons.map((r,i)=><li key={i} className="whitespace-pre-wrap break-words">{r}</li>)}</ul></div>}
  <label className="block text-sm font-semibold">Moderation reason<textarea rows={3} maxLength={800} value={note} onChange={e=>setNote(e.target.value)} className="mt-1 block w-full rounded-lg border p-2" placeholder="Required for any action"/></label>
  <div className="flex flex-wrap gap-2">
   <button type="button" className={button} disabled={busy||!note.trim()} onClick={()=>moderate(review.hidden?"restore":"hide")}>{review.hidden?"Restore review":"Hide review"}</button>
   {review.report_count>0&&<button type="button" className={button} disabled={busy||!note.trim()} onClick={()=>moderate("dismiss")}>Dismiss reports</button>}
  </div>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
 </article>;
}
export default function AdminTutorReviews(){
 const [filter,setFilter]=useState("reported"),[offset,setOffset]=useState(0),[revision,setRevision]=useState(0);
 const [state,setState]=useState(null);
 const key=JSON.stringify([filter,offset,revision]);
 useEffect(()=>{
  let live=true;
  reviewAction({action:"admin_list",filter,offset}).then(data=>{if(live)setState({key,data});}).catch(e=>{if(live)setState({key,error:e.message});});
  return()=>{live=false;};
 },[filter,offset,key]);
 const current=state?.key===key?state:null;
 const refresh=()=>setRevision(n=>n+1);
 return <section className="space-y-4">
  <h1 className="text-2xl font-extrabold">Tutor review moderation</h1>
  <div className="flex flex-wrap items-center gap-3"><label className="text-sm font-semibold">Show <select value={filter} onChange={e=>{setFilter(e.target.value);setOffset(0);}} className="rounded-lg border bg-white px-3 py-2"><option value="reported">Reported reviews</option><option value="all">All reviews</option><option value="hidden">Hidden reviews</option></select></label><button className={button} onClick={refresh}>Refresh</button></div>
  {!current&&<p role="status">Loading reviews…</p>}
  {current?.error&&<p role="alert" className="text-red-700">{current.error}</p>}
  {current?.data?.reviews.length===0&&<p className="text-sm text-[#68758c]">No reviews match this filter.</p>}
  {current?.data?.reviews.map(review=><ModerationItem key={review.id} review={review} onDone={refresh}/>)}
  <div className="flex gap-2">{offset>0&&<button className={button} onClick={()=>setOffset(Math.max(0,offset-20))}>Previous</button>}{current?.data?.more&&<button className={button} onClick={()=>setOffset(offset+20)}>Next</button>}</div>
 </section>;
}

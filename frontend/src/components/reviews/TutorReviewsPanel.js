"use client";
import {useState,useEffect,useCallback} from "react";
import {useAuth} from "@/context/AuthContext";
import {readReviews,reviewAction} from "./reviewApi";
const button="rounded-lg border border-[#dbe2ed] px-3 py-2 text-sm font-semibold text-[#26469b] disabled:opacity-50";
function ReviewItem({review,owner,canReport,onChanged}){
 const [action,setAction]=useState(""),[value,setValue]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function submit(e){
  e.preventDefault();setBusy(true);setMessage("");
  try{await reviewAction({action,reviewId:review.id,text:value});setMessage(action==="reply"?"Response saved.":"Report submitted.");setAction("");if(action==="reply")onChanged(review.id,value.trim());}
  catch(e){setMessage(e.message);}finally{setBusy(false);}
 }
 return <article className="space-y-2 border-t border-[#edf0f5] pt-4 first:border-0">
  <div className="flex flex-wrap justify-between gap-2"><span className="font-bold">{review.student}</span><span aria-label={review.rating+" out of 5"} className="text-amber-600">{"★".repeat(review.rating)}{"☆".repeat(5-review.rating)}</span></div>
  <p className="text-xs text-[#68758c]">{review.session_type==="group"?"Group live class":"One-on-one tutoring"} · {new Date(review.created_at).toLocaleDateString("en-CA")}</p>
  {review.comment?.trim()&&<p className="whitespace-pre-wrap break-words text-sm">{review.comment}</p>}
  {review.reply&&<div className="mt-2 rounded-xl bg-[#f4f7fc] p-3"><p className="text-sm font-semibold">Tutor response</p><p className="whitespace-pre-wrap break-words text-sm">{review.reply}</p></div>}
  <div className="flex gap-2">
   {owner&&<button type="button" className={button} onClick={()=>{setAction("reply");setValue(review.reply||"");setMessage("");}}>{review.reply?"Edit response":"Respond"}</button>}
   {canReport&&<button type="button" className={button} onClick={()=>{setAction("report");setValue("");setMessage("");}}>Report review</button>}
  </div>
  {action&&<form className="space-y-2" onSubmit={submit}><label className="block text-sm font-semibold">{action==="reply"?"Public response":"Reason for report"}<textarea rows={3} maxLength={800} required value={value} onChange={e=>setValue(e.target.value)} className="mt-1 block w-full rounded border p-2"/></label><button className={button} disabled={busy||!value.trim()}>{busy?"Submitting…":"Submit"}</button> <button type="button" className={button} disabled={busy} onClick={()=>setAction("")}>Cancel</button></form>}
  {message&&<p role="status" className="text-sm">{message}</p>}
 </article>;
}
export default function TutorReviewsPanel({tutorId,owner=false}){
 const {user}=useAuth();
 const [items,setItems]=useState([]),[more,setMore]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState("");
 const load=useCallback(async(offset=0)=>{
  setBusy(true);setError("");
  try{const data=await readReviews(String(tutorId),offset);setItems(previous=>offset?[...previous,...data.reviews]:data.reviews);setMore(data.more);}
  catch(e){setError(e.message);}finally{setBusy(false);}
 },[tutorId]);
 useEffect(()=>{
  let live=true;
  readReviews(String(tutorId),0).then(data=>{
   if(live){setItems(data.reviews);setMore(data.more);setBusy(false);}
  }).catch(e=>{if(live){setError(e.message);setBusy(false);}});
  return()=>{live=false;};
 },[tutorId]);
 return <section className="space-y-4"><h2 className="text-xl font-extrabold">Student reviews</h2>
  {items.map(r=><ReviewItem key={r.id} review={r} owner={owner} canReport={["student","tutor"].includes(user?.role)} onChanged={(id,reply)=>setItems(rows=>rows.map(x=>x.id===id?{...x,reply}:x))}/>)}
  {busy&&<p role="status">Loading reviews…</p>}
  {error&&<p role="alert" className="text-sm text-red-700">{error} <button type="button" className={button} onClick={()=>load()}>Retry</button></p>}
  {!busy&&!error&&!items.length&&<p className="py-8 text-center text-sm text-[#68758c]">No verified reviews yet.</p>}
  {more&&<button type="button" className={button} disabled={busy} onClick={()=>load(items.length)}>Load more reviews</button>}
 </section>;
}

"use client";
import {useState} from "react";
import {reviewAction} from "./reviewApi";
const button="rounded-xl border border-[#dbe2ed] px-4 py-2 text-sm font-semibold text-[#26469b] hover:bg-[#eef3ff] disabled:opacity-50";
export default function SessionReview({sessionType,sessionId}){
 const [open,setOpen]=useState(false),[eligible,setEligible]=useState(null),[existing,setExisting]=useState(null);
 const [rating,setRating]=useState(0),[comment,setComment]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[saved,setSaved]=useState(false);
 async function inspect(){
  setOpen(true);setBusy(true);setError("");setSaved(false);
  try{const data=await reviewAction({action:"inspect",sessionType,sessionId:String(sessionId)});setEligible(data.eligible);setExisting(data.review);setRating(data.review?.rating||0);setComment(data.review?.comment||"");}
  catch(e){setEligible(null);setError(e.message);}finally{setBusy(false);}
 }
 async function submit(e){
  e.preventDefault();if(busy||!Number.isInteger(rating)||rating<1||rating>5)return;setBusy(true);setError("");setSaved(false);
  try{const data=await reviewAction({action:"save",sessionType,sessionId:String(sessionId),rating,comment});if(!data.eligible)throw Error("This session is not eligible for a review.");if(!data.review||!Number.isInteger(data.review.rating)||data.review.rating<1||data.review.rating>5||typeof data.review.comment!=="string")throw Error("Unable to confirm your saved review. Please try again.");setExisting(data.review);setRating(data.review.rating);setComment(data.review.comment);setSaved(true);setOpen(false);}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <div className="mt-3 w-full">
  {!open?(existing?<div className="space-y-3 rounded-xl border border-[#dbe2ed] p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h3 className="font-bold">Your review</h3>
    <button type="button" className={button} onClick={inspect}>Edit review</button>
   </div>
   <p className="text-sm font-semibold"><span className="text-xl text-amber-500" aria-hidden="true">{"★".repeat(existing.rating)}{"☆".repeat(5-existing.rating)}</span> <span>{existing.rating} out of 5</span></p>
   {existing.comment?.trim()&&<p className="whitespace-pre-wrap break-words text-sm">{existing.comment}</p>}
   {existing.hidden&&<p className="text-sm text-amber-800">This review is hidden by moderation.</p>}
   {saved&&<p role="status" className="text-sm text-green-700">Your rating was saved.</p>}
  </div>:<button className={button} type="button" onClick={inspect}>Rate or review tutor</button>):<div className="space-y-3 rounded-xl border border-[#dbe2ed] p-4">
   <div className="flex items-center justify-between gap-2"><h3 className="font-bold">{existing?"Edit your review":"Review your tutor"}</h3><button type="button" className={button} disabled={busy} onClick={()=>setOpen(false)}>Close</button></div>
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   {eligible===null&&busy&&<p role="status">Checking session…</p>}
   {eligible===null&&!busy&&<button type="button" className={button} onClick={inspect}>Retry</button>}
   {eligible===false&&<p className="text-sm text-[#68758c]">Only completed sessions you booked, or completed group classes with recorded attendance, are eligible.</p>}
   {eligible===true&&<form onSubmit={submit} className="space-y-3">
    <fieldset disabled={busy}><legend className="text-sm font-semibold">Rating (required)</legend><div className="flex flex-wrap gap-1">
     {[1,2,3,4,5].map(n=><button key={n} type="button" aria-label={n+" stars"} aria-pressed={rating===n} onClick={()=>setRating(n)} className={"rounded px-2 text-2xl "+(n<=rating?"text-amber-500":"text-slate-400")}>{n<=rating?"★":"☆"}</button>)}
    </div><p className="text-xs">{rating?rating+" out of 5":"Select a star rating"}</p></fieldset>
    <label className="block text-sm font-semibold">Written review (optional)<textarea className="mt-1 w-full rounded-lg border border-[#dbe2ed] p-2" rows={4} value={comment} maxLength={800} placeholder="Share feedback if you wish" disabled={busy} onChange={e=>setComment(e.target.value)} /></label>
    <p className="text-xs text-[#68758c]">You can submit stars alone and add feedback later. Your rating and any review are public under “Verified student”. Do not share personal details. {comment.length}/800</p>
    {existing?.hidden&&<p className="text-sm text-amber-800">This review is hidden by moderation. Editing will not republish it.</p>}
    <button type="submit" disabled={busy||rating<1||rating>5} className="rounded-xl bg-[#26469b] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy?"Saving…":existing?"Save changes":comment.trim()?"Submit review":"Submit rating"}</button>
   </form>}
  </div>}
 </div>;
}

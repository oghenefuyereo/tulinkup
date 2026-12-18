"use client";
import {useEffect,useRef,useState} from "react";
import Image from "next/image";
import Link from "next/link";
import {courseRequest} from "@/lib/coursesClient";
import CourseVideoPreview from "./CourseVideoPreview";

const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6 space-y-4";
const field="w-full rounded-xl border border-[#ccd5e5] bg-white px-3 py-2 text-sm";
const muted="text-sm text-[#576782]";
const post=(base,body,signal)=>courseRequest(base+"/marketplace",{method:"POST",body,signal});
function useMarketplace(base,body,refresh=0){
 const [state,setState]=useState(null);
 const key=JSON.stringify([base,body,refresh]);
 useEffect(()=>{
  if(!body)return;
  const abort=new AbortController();
  post(base,JSON.parse(body),abort.signal).then(data=>{if(!abort.signal.aborted)setState({key,data});})
   .catch(e=>{if(!abort.signal.aborted)setState({key,error:e.message});});
  return()=>abort.abort();
 },[base,body,key]);
 return state?.key===key?state:null;
}
export function CourseThumbnail({value,title}){
 if(!value||value.length>48000||! /^[A-Za-z0-9+/]+={0,2}$/.test(value))return null;
 return <Image src={"data:image/webp;base64,"+value} alt={title?title+" course thumbnail":""} width={480} height={270} unoptimized className="aspect-video w-full rounded-xl object-cover"/>;
}
export function CourseRating({course}){
 return <p className="text-sm text-[#576782]">{Number(course.reviewCount)>0?<><span className="font-bold text-amber-700">★ {Number(course.rating).toFixed(1)}</span> ({course.reviewCount} {Number(course.reviewCount)===1?"review":"reviews"})</>:"No reviews yet"}</p>;
}
export function WishlistButton({course,onChange}){
 const [saved,setSaved]=useState(Boolean(course.wishlisted)),[pending,setPending]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 if(course.isOwner)return null;
 async function toggle(){
  if(lock.current)return;lock.current=true;setPending(true);setError("");
  try{const data=await post("/"+course.courseId,{action:"wishlist",saved:!saved});setSaved(data.wishlisted);onChange?.(data.wishlisted);}
  catch(e){setError(e.message);}finally{lock.current=false;setPending(false);}
 }
 return <div className="space-y-1"><button type="button" className="btn-secondary" aria-pressed={saved} disabled={pending} onClick={toggle}>{pending?"Saving…":saved?"♥ Saved to wishlist":"♡ Save to wishlist"}</button>{error&&<p role="alert" className="text-xs text-red-800">{error}</p>}</div>;
}
export function ShareCourse({course}){
 const [status,setStatus]=useState("");
 const [showLink,setShowLink]=useState(false);
 const url=()=>new URL("/courses/"+course.courseId,window.location.origin).href;
 async function share(){
  setStatus("");
  try{
   if(navigator.share){await navigator.share({title:course.title,url:url()});return;}
   if(navigator.clipboard){await navigator.clipboard.writeText(url());setStatus("Course link copied.");return;}
   setShowLink(true);
  }catch(err){if(err.name!=="AbortError")setShowLink(true);}
 }
 return <div className="space-y-1"><button type="button" className="btn-secondary" onClick={share}>Share course</button>{status&&<p className={muted} role="status">{status}</p>}{showLink&&<label className="block text-sm">Copy this course link<input readOnly value={url()} className={field} onFocus={e=>e.target.select()}/></label>}</div>;
}
async function prepareThumbnail(file){
 if(!file||file.size<1||file.size>5*1024*1024||!["image/jpeg","image/png","image/webp"].includes(file.type))throw new Error("Choose a JPG, PNG or WebP image up to 5 MiB.");
 const bitmap=await createImageBitmap(file);
 try{
  const canvas=document.createElement("canvas");canvas.width=480;canvas.height=270;
  const ctx=canvas.getContext("2d");if(!ctx)throw new Error("Image preparation unavailable.");
  const ratio=Math.max(480/bitmap.width,270/bitmap.height);
  ctx.fillStyle="#fff";ctx.fillRect(0,0,480,270);
  ctx.drawImage(bitmap,(480-bitmap.width*ratio)/2,(270-bitmap.height*ratio)/2,bitmap.width*ratio,bitmap.height*ratio);
  for(const quality of [.85,.65,.45,.25]){
   const raw=canvas.toDataURL("image/jpeg",quality).split(",")[1];
   if(raw&&raw.length<=48000)return raw;
  }
  throw new Error("Image too detailed. Choose a simpler thumbnail.");
 }finally{bitmap.close();}
}
function Editor({base,lesson,disabled,run,revision}){
 const state=useMarketplace(base,JSON.stringify({action:"settings"}),revision);
 const [file,setFile]=useState(null);
 const ready=lesson?.media?.find(x=>x.kind==="video"&&x.state==="ready");
 async function update(payload,message){
  await run(signal=>post(base,payload,signal),message);
 }
 return <div className="space-y-4">
  {!state?.data?<p className={state?.error?"text-sm text-red-800":muted}>{state?.error??"Loading marketplace settings…"}</p>:<>
   <div className="space-y-2"><h3 className="font-bold text-[#173472]">Course thumbnail</h3>
    <CourseThumbnail value={state.data.thumbnail}/>
    <label className="block text-sm font-semibold">Image (JPG, PNG or WebP, up to 5 MiB)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} className={field} onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
    <div className="flex flex-wrap gap-2"><button type="button" className="btn-primary" disabled={disabled||!file} onClick={async()=>{if(await run(async signal=>post(base,{action:"thumbnail",thumbnail:await prepareThumbnail(file)},signal),"Thumbnail saved."))setFile(null);}}>Save thumbnail</button>
    {state.data.thumbnail&&<button type="button" className="btn-secondary" disabled={disabled} onClick={()=>update({action:"thumbnail",thumbnail:null},"Thumbnail removed.")}>Remove thumbnail</button>}</div>
   </div>
   <div className="space-y-2 border-t pt-3"><h3 className="font-bold text-[#173472]">Free lesson preview</h3>
    <p className={muted}>Select a lesson in the outline, then allow verified users to view its saved notes and currently ready video without enrolling. Assessments, PDFs and discussions stay private.</p>
    <p className={muted}>{state.data.previewLessonId?"A free preview is configured.":"No free preview configured."}</p>
    {lesson&&<button type="button" className="btn-secondary" disabled={disabled} onClick={()=>{if(window.confirm("Allow non-enrolled users to read the saved notes and watch the selected ready video for "+lesson.title+"?"))void update({action:"preview_set",lessonId:lesson.lessonId,mediaId:ready?.mediaId??null},"Free lesson preview saved.");}}>{state.data.previewLessonId===lesson.lessonId?"Update preview for this lesson":"Use "+lesson.title+" as free preview"}</button>}
    {state.data.previewLessonId&&<button type="button" className="btn-secondary" disabled={disabled} onClick={()=>update({action:"preview_set",lessonId:null,mediaId:null},"Free preview removed.")}>Remove free preview</button>}
   </div>
   <div className="space-y-2 border-t pt-3"><h3 className="font-bold text-[#173472]">Promotional video</h3>
    <p className={muted}>Upload an introductory video of at most five minutes using Recorded video, wait until ready, then select it here. This explicitly makes that whole video available to non-enrolled viewers of the published course.</p>
    <p className={muted}>{state.data.promoMediaId?"A promotional video is configured.":"No promotional video configured."}</p>
    {ready&&Number(ready.durationSeconds)>0&&Number(ready.durationSeconds)<=300&&<button type="button" disabled={disabled} className="btn-secondary" onClick={()=>{if(window.confirm("Use this entire video as the course promotional video?"))void update({action:"promo_set",mediaId:ready.mediaId},"Promotional video saved.");}}>{state.data.promoMediaId===ready.mediaId?"Save this promotional video again":"Use selected video as promotion"}</button>}
    {state.data.promoMediaId&&<button type="button" className="btn-secondary" disabled={disabled} onClick={()=>update({action:"promo_set",mediaId:null},"Promotional video removed.")}>Remove promotional video</button>}
   </div>
  </>}
 </div>;
}
export function MarketplaceEditor(props){
 const [open,setOpen]=useState(false);
 return <section className={panel}><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-extrabold text-[#173472]">Course marketplace</h2><button type="button" className="btn-secondary" disabled={props.disabled} onClick={()=>setOpen(v=>!v)}>{open?"Close settings":"Manage marketplace"}</button></div>{open&&<Editor {...props}/>}</section>;
}
function Preview({base}){
 const state=useMarketplace(base,JSON.stringify({action:"preview"}));
 if(!state?.data)return <p role="status" className={muted}>{state?.error??"Loading preview…"}</p>;
 const data=state.data;
 return <article className="space-y-3 rounded-xl border p-3"><h3 className="font-bold text-[#173472]">{data.title}</h3>{data.mediaId&&<CourseVideoPreview path={base+"/marketplace/video/"+data.mediaId}/>}
 <p className="whitespace-pre-wrap break-words text-sm">{data.body}</p><p className={muted}>Enrol to access the complete course, assessments, resources and progress tracking.</p></article>;
}
export function MarketplacePreviews({base,course}){
 const [open,setOpen]=useState("");
 if(!course.previewLessonId&&!course.promoMediaId)return null;
 return <section className={panel}><h2 className="text-lg font-bold text-[#173472]">Course preview</h2><div className="flex flex-wrap gap-2">
 {course.promoMediaId&&<button className="btn-secondary" onClick={()=>setOpen(v=>v==="promo"?"":"promo")}>{open==="promo"?"Close promotional video":"Watch promotional video"}</button>}
 {course.previewLessonId&&<button className="btn-secondary" onClick={()=>setOpen(v=>v==="lesson"?"":"lesson")}>{open==="lesson"?"Close free lesson":"Preview free lesson"}</button>}
 </div>{open==="promo"&&<CourseVideoPreview path={base+"/marketplace/video/"+course.promoMediaId}/>}
 {open==="lesson"&&<Preview base={base}/>}</section>;
}
function ReviewForm({base,mine,onSaved}){
 const [rating,setRating]=useState(String(mine?.rating??5)),[body,setBody]=useState(mine?.body??""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 async function submit(action){
  if(lock.current)return;lock.current=true;setBusy(true);setError("");
  try{const result=await post(base,action==="review"?{action,rating:Number(rating),body}:{action});onSaved(result);}
  catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}
 }
 return <form className="space-y-3 rounded-xl border p-3" onSubmit={e=>{e.preventDefault();void submit("review");}}>
  <h3 className="font-bold text-[#173472]">{mine?"Edit your review":"Write a review"}</h3>
  <label className="block text-sm font-semibold">Rating<select className={field} value={rating} disabled={busy} onChange={e=>setRating(e.target.value)}>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} / 5 stars</option>)}</select></label>
  <label className="block text-sm font-semibold">Review (optional)<textarea className={field} rows={3} maxLength={2000} disabled={busy} value={body} onChange={e=>setBody(e.target.value)}/></label>
  <div className="flex flex-wrap gap-2"><button className="btn-primary" disabled={busy}>{busy?"Saving…":"Save review"}</button>{mine&&<button type="button" className="btn-secondary" disabled={busy} onClick={()=>{if(window.confirm("Remove your review?"))void submit("review_remove");}}>Remove review</button>}</div>
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
 </form>;
}
function Reviews({base,onChanged}){
 const [offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0);
 const state=useMarketplace(base,JSON.stringify({action:"reviews",offset}),refresh);
 if(!state?.data)return <div className={muted}>{state?.error??"Loading reviews…"}{state?.error&&<button className="btn-secondary" onClick={()=>setRefresh(v=>v+1)}>Retry</button>}</div>;
 const data=state.data;
 return <div className="space-y-3"><CourseRating course={data}/>
  {data.canReview&&<ReviewForm base={base} mine={data.mine} onSaved={result=>{setOffset(0);setRefresh(v=>v+1);onChanged?.({rating:result.rating,reviewCount:result.reviewCount});}}/>}
  {!data.reviews.length&&<p className={muted}>No reviews on this page.</p>}
  {data.reviews.map((r,i)=><article key={i} className="space-y-1 rounded-xl border p-3"><p className="text-sm font-bold">{r.author} · <span className="text-amber-700">★ {r.rating}/5</span></p><p className={muted}>{new Date(r.updatedAt).toLocaleDateString()}</p><p className="whitespace-pre-wrap break-words text-sm">{r.body}</p></article>)}
  <div className="flex gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>setOffset(v=>Math.max(0,v-10))}>Previous</button>}{data.more&&offset+10<=100000&&<button className="btn-secondary" onClick={()=>setOffset(v=>v+10)}>Next</button>}</div>
 </div>;
}
export function CourseReviews({base,course,onChanged}){
 const [open,setOpen]=useState(false);
 return <section className={panel}><div className="flex flex-wrap justify-between gap-2"><h2 className="text-lg font-bold text-[#173472]">Ratings and reviews</h2><button className="btn-secondary" onClick={()=>setOpen(v=>!v)}>{open?"Close reviews":course.enrolled?"Read or write a review":"View reviews"}</button></div>{open?<Reviews base={base} onChanged={onChanged}/>:<CourseRating course={course}/>}</section>;
}
export function RelatedCourses({base}){
 const state=useMarketplace(base,JSON.stringify({action:"related"}));
 if(!state?.data?.courses?.length)return null;
 return <section className={panel}><h2 className="text-lg font-bold text-[#173472]">Related courses</h2><div className="grid gap-3 sm:grid-cols-2">{state.data.courses.map(c=><Link href={"/courses/"+c.courseId} key={c.courseId} className="space-y-2 rounded-xl border p-3 hover:bg-slate-50"><CourseThumbnail value={c.thumbnail} title={c.title}/><p className="font-bold text-[#173472] break-words">{c.title}</p><p className={muted}>{c.tutorName}</p><CourseRating course={c}/></Link>)}</div></section>;
}

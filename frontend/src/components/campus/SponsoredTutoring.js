"use client";
import {useState,useEffect} from "react";
import {hasCurrentCampus} from "@/lib/studentCampusNav.mjs";
import Link from "next/link";
import {useAuth} from "@/context/AuthContext";
import {partnershipRequest} from "@/lib/partnershipRequest";

async function load(){
 const result=await partnershipRequest("campus",{op:"opportunities"});
 if(result.items.length)return result;
 const response=await fetch("/api/profile/campus/memberships",{
  cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(15000)
 });
 if(!response.ok)throw Object.assign(new Error("Membership unavailable"),{status:response.status});
 const data=await response.json();
 if(!data.success||!Array.isArray(data.memberships))throw new Error("Membership unavailable");
 return {...result,joined:hasCurrentCampus(data.memberships)};
}
const field="mt-2 block w-full rounded-xl border p-3 font-normal";
function failure(e){
 return ({400:"Check your subject and experience.",401:"Sign in again to continue.",403:"Verify your student account and sign in again.",404:"This opportunity is unavailable. Refresh to check your campus.",409:"This intake or application has changed. Refresh to see the latest status."})[e.status]||"Could not confirm the result. Refresh before trying again.";
}
function Opportunities(){
 const [page,setPage]=useState(null),[message,setMessage]=useState(""),[busy,setBusy]=useState(true);
 useEffect(()=>{
  let active=true;
  load().then(r=>{if(active)setPage(r);}).catch(e=>{if(active)setMessage(failure(e));}).finally(()=>{if(active)setBusy(false);});
  return ()=>{active=false;};
 },[]);
 async function run(body){
  if(busy)return;
  setBusy(true);setMessage("");
  let saved=false;
  try{
   if(body){await partnershipRequest("campus",body);saved=true;}
   const result=await load();setPage(result);
   if(saved)setMessage(body.op==="visibility"?"Directory preference saved.":body.op==="applySponsored"?"Application sent. Return here to check your status.":"Application withdrawn.");
  }catch(e){setPage(null);setMessage(saved?"Changes saved. Refresh for the latest status.":failure(e));}
  finally{setBusy(false);}
 }
 return <fieldset className="min-w-0 space-y-4" disabled={busy}>
  <div className="flex flex-wrap items-center justify-between gap-3">
   <h2 className="text-lg font-bold">Open programs and your applications</h2>
   <button className="btn-secondary" onClick={()=>run()}>{busy?"Checking…":"Refresh"}</button>
  </div>
  {message&&<p role="status" className="rounded-xl bg-blue-50 p-4">{message}</p>}
  {page?.items.length===0&&<div className="panel space-y-3 p-5">
   {page.joined?<>
    <h3 className="font-bold">No sponsored openings right now</h3>
    <p>Your campus membership is verified. Check back when your school opens applications.</p>
    <Link className="btn-secondary" href="/dashboard/student/campuses">My campuses</Link>
   </>:<>
    <h3 className="font-bold">Join your campus to apply</h3>
    <p>Verify your school email as a current student to see sponsored tutoring opportunities.</p>
    <Link className="btn-primary" href="/campus/join">Join your campus</Link>
   </>}
  </div>}
  {page?.items.map(item=><article key={item.id} className="panel space-y-4 break-words p-5">
   <h3 className="text-xl font-bold text-[#173472]">{item.name}</h3>
   <p className="whitespace-pre-wrap">{item.terms}</p>
   {item.status?<><p className="rounded-xl bg-blue-50 p-4 font-semibold">{item.subject} · <span className="capitalize">{item.listing?"Confirmed":item.status}</span></p>
    {item.listing&&<div className="space-y-3 rounded-xl border p-4">
     <h4 className="font-bold">Campus tutor directory</h4>
     <p>{item.listing.visible?"Listed":"Private"} · {item.listing.subject}</p>
     <p className="break-all">{item.listing.url}</p>
     <p>Listing shares your name, subject and school tutoring link with verified current students at this campus.</p>
     <button className="btn-primary" onClick={()=>run({op:"visibility",listing:item.listing.id,visible:!item.listing.visible})}>{item.listing.visible?"Hide my listing":"List me as a sponsored tutor"}</button>
    </div>}
    {["pending","shortlisted"].includes(item.status)&&<button className="btn-secondary" onClick={()=>{if(window.confirm("Withdraw your application? You cannot reapply during this intake."))void run({op:"withdrawSponsored",intake:item.id});}}>Withdraw application</button>}
   </>:item.accepting&&<form className="space-y-4" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);
    void run({op:"applySponsored",intake:item.id,subject:f.get("subject"),experience:f.get("experience"),consent:f.has("consent")});
   }}>
    <label className="block font-semibold">Subjects or course codes<input className={field} required name="subject" minLength={2} maxLength={100}/></label>
    <label className="block font-semibold">Relevant experience and availability<textarea rows={5} className={field} name="experience" required minLength={10} maxLength={1200}/></label>
    <p>Submit once per intake. Leave out student numbers, banking details and other sensitive information.</p>
    <label className="block"><input type="checkbox" name="consent" required/> Share my name and application with {item.name} for review.</label>
    <button className="btn-primary">Submit application</button>
   </form>}
  </article>)}
  <Link href="/campus" className="block font-bold text-[#26469b]">Explore volunteer tutoring →</Link>
 </fieldset>;
}
export default function SponsoredTutoring(){
 const {user,loading}=useAuth();
 return <main className="min-w-0 space-y-5 pb-24">
  <Link className="font-semibold text-[#26469b]" href="/campus">← Campus</Link>
  <header className="space-y-3 rounded-2xl bg-[#173472] p-6 text-white">
   <h1 className="text-2xl font-extrabold">Institution-Sponsored Peer Tutoring</h1>
   <p>Apply for paid tutoring opportunities at your school. Your institution handles hiring and compensation.</p>
  </header>
  {process.env.NEXT_PUBLIC_CAMPUS_MEMBERSHIP_ENABLED!=="true"?<p>Campus applications are currently unavailable.</p>:loading?<p>Checking your account…</p>:!user?<Link className="btn-primary" href="/login">Sign in with a student account</Link>:user.role!=="student"?<p>Applications are available to verified student accounts.</p>:<Opportunities key={user.id??user.userId}/>}
 </main>;
}

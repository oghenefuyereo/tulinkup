"use client";
import Link from "next/link";
import {useState} from "react";
import {partnershipRequest} from "@/lib/partnershipRequest";
export default function Verify(){
 const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function confirm(){
  const token=new URLSearchParams(window.location.hash.slice(1)).get("token");
  if(!/^[a-f0-9]{64}$/.test(token||"")){setError("Open the complete link in your verification email.");return;}
  setBusy(true);setError("");
  try{
   const data=await partnershipRequest("verify",{token});
   setResult(data);window.history.replaceState(null,"",window.location.pathname);
  }catch(e){setError(e.status===404?"This link was used or has expired. Check for a confirmation email before applying again.":"Unable to verify right now. Please try again.");}
  finally{setBusy(false);}
 }
 return <section className="mx-auto my-14 max-w-lg space-y-5 rounded-2xl border border-slate-200 bg-white p-7 text-[#173472]">
  <h1 className="text-2xl font-extrabold">{result?"Request under review":"Confirm your work email"}</h1>
  {result?<><p>{result.existing?"You already have an application under review. Your earlier details are unchanged.":"Your email is verified. Our team will follow up by email."}</p>
   {result.booking&&<><p>Online booking requires a verified TuLinkUp account. You can also wait for our team to contact you.</p><Link className="btn-primary inline-flex" href={result.booking}>Book a demo</Link></>}</>:
   <><p>Confirm only if you submitted a partnership or demo request. This sends your details to the TuLinkUp team for review.</p>
   <button className="btn-primary" disabled={busy} onClick={confirm}>{busy?"Verifying…":"Verify and submit"}</button></>}
  {error&&<p role="alert" className="text-red-800">{error}</p>}
  <Link href="/institutions/partner" className="block font-bold underline">Back to partnerships</Link>
 </section>;
}

"use client";
import AuthCard from "@/components/AuthCard";
import {useState} from "react";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";
const input="form-input mt-2 block min-w-0 font-normal";
function Field({label,name,type="text",max=120,options,optional=false,placeholder}){
  return <label className="block min-w-0 text-sm font-semibold">{label}{optional?" (optional)":""}
    {options?<select name={name} className={input} required defaultValue=""><option value="" disabled>Choose one</option>{options.map(x=><option key={x}>{x}</option>)}</select>:
      <input className={input} required={!optional} minLength={2} maxLength={max} type={type} name={name} placeholder={placeholder}/>}
  </label>;
}
export default function PartnershipForm({demoOnly=false}){
  const [demo,setDemo]=useState(demoOnly),[busy,setBusy]=useState(false),[error,setError]=useState(""),[sent,setSent]=useState("");
  async function submit(event){
    event.preventDefault();if(busy)return;
    const form=new FormData(event.currentTarget);
    const data={...Object.fromEntries(form),services:form.getAll("services"),consent:form.has("consent"),demo};
    if(!data.services.length){setError("Select at least one service.");return;}
    setBusy(true);setError("");
    try{
      await partnershipRequest("apply",data);
      setSent(data.email);window.scrollTo(0,0);
    }catch(e){
      setError(({400:"Check your details. Use an HTTPS website and a work email matching its domain, such as name@school.edu and https://school.edu.",
        429:"Please wait a minute before trying again. Each address can request three emails per hour.",
        403:"Please reopen the form from TuLinkUp and try again."})[e.status]||"We couldn’t confirm delivery. Check your inbox first, then retry in a minute.");
    }finally{setBusy(false);}
  }
  return <AuthCard title={sent?"Check your work email":demo?"Request a campus demo":"Partner with TuLinkUp"}
    description={sent?null:"Explore peer tutoring, courses, live classrooms and recruitment for your learning community."}>
        {!demoOnly&&!sent&&<div className="grid grid-cols-2 gap-2">
          {[false,true].map(value=><button type="button" key={String(value)} aria-pressed={demo===value}
            className="rounded-xl border border-slate-200 p-3 font-bold aria-pressed:border-[#26469b] aria-pressed:bg-blue-50 aria-pressed:text-[#26469b]"
            onClick={()=>setDemo(value)}>{value?"Request a demo":"Partnership"}</button>)}
        </div>}
        <section id="request">
        {sent&&<div role="status" className="space-y-4">
          <p className="break-words">Use the link sent to {sent} within 30 minutes to submit your request for review. Check spam if it hasn’t arrived.</p>
          <button className="btn-secondary" onClick={()=>setSent("")}>Correct details or resend</button></div>}
        <form hidden={Boolean(sent)} onSubmit={submit} className="space-y-6">
          <input name="trap" tabIndex={-1} aria-hidden="true" autoComplete="off" className="hidden"/>
          <div className="grid gap-5">
            <Field name="institution" max={180} label="Institution name"/>
            <Field name="type" label="Institution type" options={["College","University","School","Training provider","Other"]}/>
            <Field name="country" max={90} label="Country"/>
            <Field name="size" label="Student population" options={["Under 500","500–1,999","2,000–9,999","10,000+"]}/>
            <Field name="website" type="url" label="Official website" max={500} placeholder="https://school.edu"/>
            <Field name="email" type="email" label="Institutional email" max={254} placeholder="you@school.edu"/>
            <Field name="representative" label="Full name"/>
            <Field name="role" max={100} label="Job title"/>
            <Field name="phone" max={35} label="Phone" type="tel" optional/>
          </div>
          <fieldset><legend className="font-bold">Which services interest you?</legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">{["Peer tutoring","Sponsored tutoring","Courses","Virtual classrooms","Campus community","Reporting","Jobs and recruitment"].map(s=>
              <label key={s} className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm"><input name="services" type="checkbox" value={s}/>{s}</label>)}</div>
          </fieldset>
          <label className="block text-sm font-semibold">Additional information (optional)<textarea className="form-input mt-2 block h-28 py-3 font-normal" name="message" maxLength={1500} rows={4} placeholder="What would you like to achieve? Please leave out student records."/></label>
          <label className="flex items-start gap-3 rounded-xl bg-blue-50 p-4 text-sm font-semibold"><input type="checkbox" className="mt-1" disabled={demoOnly} checked={demo} onChange={e=>setDemo(e.target.checked)}/>I would like a demo.</label>
          <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1" name="consent" required/><span>I agree that TuLinkUp may use these details to review my request and contact me. <Link href="/privacy" target="_blank" className="underline">Privacy policy</Link></span></label>
          {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy?"Sending…":"Send verification email"}</button>
        </form>
      </section>
      <p className="border-t border-[#e2e7ef] pt-5 text-center">Already a partner? <Link className="font-bold text-[#26469b]" href="/institutions/dashboard">Institution administrator sign-in</Link></p>
  </AuthCard>;
}

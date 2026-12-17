"use client";
import {useState} from "react";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";
const input="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-base font-normal text-[#17233d] focus:ring-2 focus:ring-[#26469b]";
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
  return <div className="mx-auto max-w-6xl px-4 py-8 text-[#173472] sm:py-12">
    <section className="overflow-hidden rounded-3xl bg-[#173472] px-6 py-10 text-white sm:px-12 sm:py-14">
      <div className="mb-5 h-1 w-14 rounded bg-[#f4c827]"/>
      <p className="text-sm font-bold uppercase tracking-widest text-[#f4cd3b]">TuLinkUp for institutions</p>
      <h1 className="mt-4 max-w-2xl text-4xl font-extrabold tracking-tight sm:text-5xl">Bring your campus together.</h1>
      <p className="mt-5 max-w-2xl text-lg leading-8 text-blue-100">Connect students with peer tutors, run live classes and recruit students for campus jobs, internships and co-op placements.</p>
      {!sent&&!demoOnly&&<div className="mt-7 flex flex-wrap gap-3">
        <a href="#request" className="rounded-xl bg-[#f4cd3b] px-5 py-3 font-bold text-[#173472]" onClick={()=>setDemo(false)}>Request a partnership</a>
        <a href="#request" className="rounded-xl border border-blue-200 px-5 py-3 font-bold" onClick={()=>setDemo(true)}>Request a demo</a>
      </div>}
    </section>
    <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_2fr]">
      <aside className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-xl font-extrabold">How it works</h2>
        {["Tell us about your institution and choose the services you want to explore.","Verify your work email within 30 minutes. You can apply without a TuLinkUp account.","Our team reviews your request and follows up about a demo or next steps."].map((step,i)=>
          <div key={step} className="flex gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-50 font-bold text-[#26469b]">{i+1}</span><p className="text-sm leading-6 text-slate-600">{step}</p></div>)}
        <p className="border-t border-slate-200 pt-4 text-sm leading-6">Joining as a student? <Link className="font-bold text-[#26469b] underline" href="/campus">Find your campus</Link></p>
      </aside>
      <section id="request" className="scroll-mt-28 rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
        {sent&&<div role="status" className="space-y-4"><h2 className="text-2xl font-extrabold">Check your work email</h2>
          <p className="break-words">Use the link sent to {sent} within 30 minutes to submit your request for review. Check spam if it hasn’t arrived.</p>
          <button className="btn-secondary" onClick={()=>setSent("")}>Correct details or resend</button></div>}
        <form hidden={Boolean(sent)} onSubmit={submit} className="space-y-6">
          <h2 className="text-2xl font-extrabold">{demo?"Request a campus demo":"Partnership application"}</h2>
          <input name="trap" tabIndex={-1} aria-hidden="true" autoComplete="off" className="hidden"/>
          <div className="grid gap-4 sm:grid-cols-2">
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
          <label className="block text-sm font-semibold">Additional information (optional)<textarea className={input} name="message" maxLength={1500} rows={4} placeholder="What would you like to achieve? Please leave out student records."/></label>
          <label className="flex items-start gap-3 rounded-xl bg-blue-50 p-4 text-sm font-semibold"><input type="checkbox" className="mt-1" disabled={demoOnly} checked={demo} onChange={e=>setDemo(e.target.checked)}/>I would like a demo.</label>
          <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1" name="consent" required/><span>I agree that TuLinkUp may use these details to review my request and contact me. <Link href="/privacy" target="_blank" className="underline">Privacy policy</Link></span></label>
          {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
          <button className="btn-primary" disabled={busy}>{busy?"Sending…":"Send verification email"}</button>
        </form>
      </section>
    </div>
  </div>;
}

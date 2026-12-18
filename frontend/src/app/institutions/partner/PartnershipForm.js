"use client";
import AuthCard from "@/components/AuthCard";
import {useRef, useState} from "react";
import Link from "next/link";
import {partnershipRequest} from "@/lib/partnershipRequest";
const steps = ["Institution details", "Contact information", "Partnership interests"];
const input="form-input mt-2 block min-w-0 font-normal";
function Field({label,name,type="text",max=120,options,optional=false,placeholder,pattern}){
  return <label className="block min-w-0 text-sm font-semibold">{label}{optional?" (optional)":""}
    {options?<select name={name} className={input} required defaultValue=""><option value="" disabled>Choose one</option>{options.map(x=><option key={x}>{x}</option>)}</select>:
      <input className={input} required={!optional} minLength={2} maxLength={max} type={type} pattern={pattern} name={name} placeholder={placeholder}/>}
  </label>;
}
export default function PartnershipForm({demoOnly=false}){
  const [demo,setDemo]=useState(demoOnly),[busy,setBusy]=useState(false),[error,setError]=useState(""),[sent,setSent]=useState("");
  const [step, setStep] = useState(0);
  const heading = useRef(null);
  const last = step === steps.length - 1;

  function move(next, invalid) {
    setStep(next);
    setError("");
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      if (invalid) invalid.reportValidity();
      else heading.current?.focus({preventScroll:true});
    });
  }

  async function submit(event){
    event.preventDefault();if(busy)return;
    // Keep all fields mounted for Back and FormData. Validate through the current step only.
    const panels = event.currentTarget.querySelectorAll("[data-step]");
    for (let i = 0; i <= step; i++) {
      const invalid = panels[i].querySelector("input:invalid, select:invalid, textarea:invalid");
      if (invalid) {
        if (i === step) invalid.reportValidity();
        else move(i, invalid);
        return;
      }
    }
    if (!last) return move(step + 1);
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
  return <AuthCard message={sent ? "verify" : "partnership"} wide title={sent?"Check your work email":demoOnly?"Request a campus demo":"Partner with TuLinkUp"}>
      <section id="request">
        {!sent && <div className="mb-4">
          <h2 ref={heading} tabIndex={-1} className="flex flex-wrap items-baseline justify-between gap-1 font-bold text-[#173472] outline-none">
            <span>{steps[step]}</span>
            <span className="text-xs font-semibold text-[#566680]">Step {step+1} of 3</span>
          </h2>
          <ol aria-label="Application progress" className="mt-2 flex gap-2">
            {steps.map((label,i)=><li key={label} aria-current={step===i?"step":undefined}
              className={`h-1.5 flex-1 rounded-full ${i<=step?"bg-[#26469b]":"bg-[#e2e7ef]"}`}>
              <span className="sr-only">{label}</span>
            </li>)}
          </ol>
        </div>}
        {sent&&<div role="status" className="space-y-4">
          <p className="break-words">Use the link sent to {sent} within 30 minutes to submit your request for review. Check spam if it hasn’t arrived.</p>
          <button className="btn-secondary" onClick={()=>{setSent("");move(1);}}>Correct details or resend</button></div>}
        <form hidden={Boolean(sent)} onSubmit={submit} noValidate className="space-y-5">
          <input name="trap" tabIndex={-1} aria-hidden="true" autoComplete="off" className="hidden"/>
          <div data-step hidden={step!==0}>
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            <Field name="institution" max={180} label="Institution name"/>
            <Field name="type" label="Institution type" options={["College","University","School","Training provider","Other"]}/>
            <Field name="country" max={90} label="Country"/>
            <Field name="size" label="Student population" options={["Under 500","500–1,999","2,000–9,999","10,000+"]}/>
            <div className="sm:col-span-2">
              <Field name="website" type="url" pattern="https://.+" label="Official website" max={500} placeholder="https://school.edu"/>
            </div>
          </div>
          </div>
          <div data-step hidden={step!==1}>
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              <Field name="representative" label="Full name"/>
              <Field name="role" max={100} label="Job title"/>
              <Field name="email" type="email" label="Institutional email" max={254} placeholder="you@school.edu"/>
              <Field name="phone" max={35} label="Phone" type="tel" optional/>
            </div>
          </div>
          <div data-step hidden={!last} className="space-y-4">
          <fieldset><legend className="font-bold">Which services interest you?</legend>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">{["Peer tutoring","Sponsored tutoring","Courses","Virtual classrooms","Campus community","Reporting","Jobs and recruitment"].map(s=>
              <label key={s} className="flex items-center gap-2 cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-sm has-checked:border-[#26469b] has-checked:bg-blue-50"><input name="services" type="checkbox" value={s}/>{s}</label>)}</div>
          </fieldset>
          <details><summary className="cursor-pointer font-semibold text-[#26469b]">Additional information (optional)</summary>
            <textarea aria-label="Additional information" className="form-input mt-2 block h-20 py-2 font-normal" name="message" maxLength={1500} rows={2} placeholder="What would you like to achieve? Please leave out student records."/>
          </details>
          {!demoOnly&&<label className="flex items-start gap-3 font-semibold"><input type="checkbox" className="mt-1" checked={demo} onChange={e=>setDemo(e.target.checked)}/>I would like a demo.</label>}
          <label className="flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1" name="consent" required/><span>I agree that TuLinkUp may use these details to review my request and contact me. <Link href="/privacy" target="_blank" className="underline">Privacy policy</Link></span></label>
          </div>
          {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
          <div className="flex flex-wrap gap-3">
            {step>0&&<button className="btn-secondary px-3" type="button" disabled={busy} onClick={()=>move(step-1)}>← Back</button>}
            <button type="submit" className="btn-primary flex-1 px-3 disabled:opacity-60" disabled={busy}>
              {busy?"Sending…":last?"Send verification email":"Continue →"}
            </button>
          </div>
        </form>
      </section>
      {!sent && step===0 && <p className="border-t border-[#e2e7ef] pt-5 text-center">Already a partner? <Link className="font-bold text-[#26469b]" href="/institutions/dashboard">Sign in</Link></p>}
  </AuthCard>;
}

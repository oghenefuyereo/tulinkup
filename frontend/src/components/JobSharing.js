"use client";
import {useState,useEffect} from "react";
import Image from "next/image";
import Link from "next/link";
import {jobPath,shareLinks,logoPath} from "@/lib/jobLinks.mjs";

export function CompanyLogo({company}){
 return company?.id&&company.logo?<Image unoptimized src={logoPath(company)} width={64} height={64} alt="" className="h-16 w-16 shrink-0 rounded-xl border bg-white object-contain p-1"/>:<span aria-hidden="true" className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-[#eef2fc] text-xl font-bold text-[#26469b]">{(company?.name||"Company").trim().charAt(0).toUpperCase()}</span>;
}
export function ShareJob({id,title,company=false}){
 const [links,set]=useState(null),[notice,say]=useState("");
 const path=jobPath(id,company);
 useEffect(()=>{
  const t=setTimeout(()=>set({...shareLinks(window.location.origin,path,title),native:typeof navigator.share==="function"}),0);
  return ()=>clearTimeout(t);
 },[path,title]);
 return <details className="rounded-xl border border-[#e2e7ef] bg-white p-3 text-sm text-[#173472]">
  <summary className="cursor-pointer font-bold text-[#26469b]">{company?"Share company profile":"Share job"}</summary>
  {links&&<div className="mt-3 space-y-3">
   <input aria-label="Public link" className="w-full rounded-lg border p-2" readOnly value={links.href} onFocus={e=>e.target.select()}/>
   <div className="flex flex-wrap items-center gap-3 font-semibold">
    <button type="button" className="btn-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(links.href);say("Link copied.");}catch{say("Select and copy the link above.");}}}>Copy link</button>
    <a href={links.linkedin} target="_blank" rel="noopener noreferrer">LinkedIn ↗</a>
    <a href={links.whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp ↗</a>
    {links.native&&<button type="button" onClick={async()=>{try{await navigator.share({title,url:links.href});}catch(e){if(e.name!=="AbortError")say("Use Copy link instead.");}}}>More apps</button>}
   </div><p role="status">{notice}</p>
  </div>}
 </details>;
}
export function CompanyIntro({company,linked=true}){
 return <div className="space-y-3 break-words">
  <div className="flex items-center gap-4"><CompanyLogo company={company}/>
   <div className="min-w-0">
    {linked?<Link className="text-xl font-bold text-[#26469b] underline" href={jobPath(company.id,true)}>{company.name}</Link>:<h1 className="text-3xl font-extrabold">{company.name}</h1>}
    <p>{[company.industry,company.location].filter(Boolean).join(" · ")}</p>
   </div>
  </div>
  <p className="whitespace-pre-wrap">{company.about}</p>
  <a href={company.website} className="font-semibold text-[#26469b]" rel="noopener noreferrer nofollow" target="_blank">Visit website ↗</a>
 </div>;
}
export function JobDeadline({value}){
 const [local,set]=useState(null);
 useEffect(()=>{const t=setTimeout(()=>{const d=new Date(value);set(Number.isFinite(d.getTime())?{value,label:new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(d)}:null);},0);return ()=>clearTimeout(t);},[value]);
 const date=new Date(value);
 if(!value||!Number.isFinite(date.getTime()))return <span>Not specified</span>;
 return <time dateTime={date.toISOString()}>{local?.value===value?local.label:date.toUTCString()}</time>;
}
export function RoleSummary({job}){
 const {info}=job;
 return <article className="panel min-w-0 space-y-4 break-words p-5 sm:p-6">
  <div className="flex items-center gap-3"><CompanyLogo company={job.company||{name:job.org}}/><div>
  <p className="font-semibold text-[#26469b]">{job.org||job.company?.name}</p>
  {job.company?.id&&<p className="text-sm text-[#68758c]">Approved employer</p>}</div></div>
  <h1 className="text-3xl font-extrabold text-[#173472]">{info.title}</h1>
  <div className="flex flex-wrap gap-2">{[info.type,info.arrangement,info.location].filter(Boolean).map((v,i)=><span key={i} className="rounded-lg bg-[#eef2fc] px-3 py-2 text-sm font-semibold text-[#173472]">{v}</span>)}</div>
  <p className="text-lg font-bold">{info.pay}</p>
  <p className="text-sm text-[#68758c]">Application deadline: <JobDeadline value={job.deadline}/></p>
  <section className="border-t pt-4"><h2 className="mb-3 text-xl font-bold text-[#173472]">Job description</h2><p className="whitespace-pre-wrap leading-7">{info.description}</p></section>
 </article>;
}

"use client";
import {useState,useEffect} from "react";
import Image from "next/image";
import Link from "next/link";
import ContentShare from "./ContentShare";
import {jobPath,logoPath} from "@/lib/jobLinks.mjs";

export function CompanyLogo({company}){
 return company?.id&&company.logo?<Image unoptimized src={logoPath(company)} width={64} height={64} alt="" className="h-16 w-16 shrink-0 rounded-xl border bg-white object-contain p-1"/>:<span aria-hidden="true" className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-[#eef2fc] text-xl font-bold text-[#26469b]">{(company?.name||"Company").trim().charAt(0).toUpperCase()}</span>;
}
export function ShareJob({id,company=false}){
 return <ContentShare kind={company?"company":"job"} id={id} label={company?"Share company profile":"Share job"}/>;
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
export function RoleSummary({job,children,footer}){
 const {info}=job;
 return <article className="panel min-w-0 space-y-4 break-words p-5 sm:p-6">
  <div className="flex items-center gap-3"><CompanyLogo company={job.company||{name:job.org}}/><div>
  <p className="font-semibold text-[#26469b]">{job.org||job.company?.name}</p>
  {job.company?.id&&<p className="text-sm text-[#68758c]">Approved employer</p>}</div></div>
  <h1 className="text-3xl font-extrabold text-[#173472]">{info.title}</h1>
  <div className="flex flex-wrap gap-2">{[info.type,info.arrangement,info.location].filter(Boolean).map((v,i)=><span key={i} className="rounded-lg bg-[#eef2fc] px-3 py-2 text-sm font-semibold text-[#173472]">{v}</span>)}</div>
  <p className="text-lg font-bold">{info.pay}</p>
  <p className="text-sm text-[#68758c]">Application deadline: <JobDeadline value={job.deadline}/></p>
  {children}
  <section className="space-y-4 border-t pt-5" aria-label="Job description">
   {job.company?.about&&!info.description?.toLowerCase().includes("about "+job.company.name.toLowerCase())&&<div><h2 className="mb-2 text-lg font-bold">About {job.company.name}</h2><p className="whitespace-pre-wrap leading-7">{job.company.about}</p></div>}
   <JobDescription text={info.description}/>
  </section>
  {job.company?.id&&<Link className="block border-t pt-4 font-semibold text-[#26469b]" href={jobPath(job.company.id,true)}>About {job.company.name} →</Link>}
  {footer}
 </article>;
}

function JobDescription({text}){
 return <div className="space-y-2 leading-7">{String(text||"").split(/\r?\n/).map((line,i)=>{
 const value=line.trim(); if(!value)return null;
 const heading=value.replace(/^#{1,6}\s+/,"").replace(/^\*\*|\*\*$/g,"");
 if(/^#{1,6}\s/.test(value)||/^\*\*.+\*\*$/.test(value)||/^(about .+|responsibilities|requirements|what we offer|qualifications|benefits):?$/i.test(heading))return <h2 key={i} className="pt-3 text-lg font-bold text-[#173472]">{heading}</h2>;
 if(/^[-*]\s+/.test(value))return <p key={i} className="pl-4">• {value.replace(/^[-*]\s+/,"")}</p>;
 return <p key={i}>{value}</p>;
 })}</div>;
}

"use client";
import {useState} from "react";
import Image from "next/image";
import {companyInitial} from "@/lib/employerBrand.mjs";

// Private dashboard images come from the authenticated brand response.
// Do not use the public company-logo endpoint for private profiles.
export default function EmployerBrandLogo({name,src,size=44,preview=false}){
 const [failedSrc,setFailedSrc]=useState(null);
 const available=Boolean(src)&&failedSrc!==src;
 const sizeClass=size===96?"size-24":size===64?"size-16":"size-11";
 return <div className="shrink-0">
  <div className={sizeClass+" grid place-items-center overflow-hidden rounded-xl border border-slate-200 bg-white"}>
   {available?<Image unoptimized src={src} alt={(name||"Company")+(preview?" logo preview":" logo")} width={size} height={size}
    className="h-full w-full object-contain p-1" onError={()=>setFailedSrc(src)}/>:
    <span aria-hidden="true" className="grid h-full w-full place-items-center bg-[#eef2fc] text-xl font-bold text-[#26469b]">{companyInitial(name)}</span>}
  </div>
  {preview&&src&&!available&&<p role="status" className="mt-2 text-xs text-slate-600">Logo preview unavailable. Choose another image if needed.</p>}
 </div>;
}

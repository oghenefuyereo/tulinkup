import {cache} from "react";
import {validId,jobPath,logoPath} from "./jobLinks.mjs";
export const publicPage=cache(async(kind,id,page=0)=>{
 if(!validId(id)||!["job","company"].includes(kind))return null;
 const endpoint=new URL("/api/recruitment/public/"+kind+"/"+id,process.env.API_URL||"http://localhost:5001");
 endpoint.searchParams.set("page",String(page));
 const r=await fetch(endpoint,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
 if(r.status===404)return null;
 if(!r.ok)throw new Error("Careers service unavailable");
 return r.json();
});
export function pageMetadata(data){
 if(!data)return {title:"TuLinkUp Careers",description:"Sign in to check access to this opportunity.",robots:{index:false,follow:false},openGraph:{title:"TuLinkUp Careers",images:[]}};
 const {company,info,origin}=data;
 const title=info?info.title+" at "+company.name:company.name+" careers";
 const description=(info?[info.type,info.location,info.pay,info.description].filter(Boolean).join(" · "):company.about).slice(0,200);
 const url=new URL(jobPath(info?data.id:company.id,!info),origin).href;
 const images=company.logo?[new URL(logoPath(company),origin).href]:[];
 return {title,description,alternates:{canonical:url},openGraph:{title,description,url,type:"website",images},twitter:{card:"summary",title,description,images}};
}

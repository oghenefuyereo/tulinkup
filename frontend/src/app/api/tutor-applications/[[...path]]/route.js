import { NextResponse } from "next/server";
import { cookies } from "next/headers";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
function reply(data,status=200) {
  return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
}
function fail(message,status){return reply({success:false,message},status);}
async function proxy(request,context){
  try {
    const {path}=await context.params;
    const endpoint=Array.isArray(path)?path.join("/"):"";
    const methods={me:"GET",draft:"PUT",submit:"POST"};
    if(!Object.hasOwn(methods,endpoint)) return fail("Endpoint not found.",404);
    const method=methods[endpoint];
    if(request.method!==method) return fail("Method not allowed.",405);
    if(new URL(request.url).search) return fail("Unexpected query parameters.",400);
    const token=(await cookies()).get("tulinkup_token")?.value;
    if(!token) return fail("Please log in to continue.",401);
    let body;
    if(method!=="GET") {
      const origin=new URL(process.env.APP_ORIGIN || request.url).origin;
      const site=request.headers.get("sec-fetch-site");
      if(request.headers.get("origin")!==origin || (site && site!=="same-origin")) return fail("Invalid request origin.",403);
      if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json") return fail("JSON required.",415);
      if(!request.body) return fail("JSON required.",400);
      const reader=request.body.getReader();
      const chunks=[]; let size=0; let timer;
      const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);});
      try {
        while(true){
          const part=await Promise.race([reader.read(),deadline]);
          if(!part){void reader.cancel().catch(()=>{});return fail("Request timeout.",408);}
          if(part.done) break;
          size+=part.value.byteLength;
          if(size>65536){void reader.cancel().catch(()=>{});return fail("Request too large.",413);}
          chunks.push(Buffer.from(part.value));
        }
        try {body=JSON.stringify(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))));}
        catch{return fail("Invalid JSON.",400);}
      } finally {clearTimeout(timer);reader.releaseLock();}
    }
    const base=(process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const response=await fetch(`${base}/api/tutor-applications/${endpoint}`,{
      method,headers:{Authorization:`Bearer ${token}`,Accept:"application/json",...(body!==undefined?{"Content-Type":"application/json"}:{})},
      ...(body!==undefined?{body}:{}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)
    });
    const messages={400:"Invalid application answers.",401:"Please log in to continue.",403:"Tutor access required.",409:"Application changed. Refresh before continuing.",415:"JSON required.",429:"Too many requests.",503:"Application unavailable."};
    if(!response.ok) return fail(messages[response.status] || "Application unavailable.",Object.hasOwn(messages,response.status)?response.status:502);
    if(!response.headers.get("content-type")?.includes("application/json")) return fail("Invalid application response.",502);
    const data=await response.json();
    if(data?.success!==true || data.environment!=="live" || !Object.hasOwn(data,"application")) return fail("Invalid application response.",502);
    if(method==="GET" &&
       data.profileApproval!==null &&
       !["pending","approved","rejected"].includes(data.profileApproval)) {
      return fail("Invalid approval status.",502);
    }

    const profileFields=method==="GET"
      ? {profileApproval:data.profileApproval}
      : {};

    const a=data.application;
    if(a===null && method==="GET") return reply({success:true,environment:"live",application:null,...profileFields});
    if(!a || a.environment!=="live" || typeof a.answers!=="object" || !a.answers || Array.isArray(a.answers)) return fail("Invalid application response.",502);
    if(!Number.isSafeInteger(a.write_version) || a.write_version < 1) return fail("Invalid application version.",502);
    const answers={};
    for(const key of ["experience","motivation","teachingApproach","professionalBoundaries","safeguarding"]){
      if(Object.hasOwn(a.answers,key)){if(typeof a.answers[key]!=="string" || a.answers[key].length>2000)return fail("Invalid application response.",502);answers[key]=a.answers[key];}
    }
    return reply({success:true,environment:"live",...profileFields,application:{status:a.status,revision:a.revision,write_version:a.write_version,answers,declared:a.declared,environment:a.environment,updated_at:a.updated_at,submitted_at:a.submitted_at}});
  } catch {return fail("Application temporarily unavailable.",502);}
}
export const GET=proxy;
export const PUT=proxy;
export const POST=proxy;

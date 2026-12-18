import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isSameOriginAuthRequest, isJsonAuthRequest } from "@/lib/authMutationSecurity";
import { isTrustedAdminOrigin } from "@/lib/adminMutationSecurity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    ...(status === 429 ? {"Retry-After":"60"} : {})
  }});
}
function fail(status, message) { return reply({success:false,message},status); }

async function boundedJson(body, limit, signal) {
  if (!body) throw new Error("Missing body");
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let size = 0, content = "";
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort",abort,{once:true});
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done,value} = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Response limit exceeded");
      content += decoder.decode(value,{stream:true});
    }
    return JSON.parse(content + decoder.decode());
  } finally {
    signal.removeEventListener("abort",abort);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function POST(request,{params}){
 const {mode}=await params;
 if(!["student","employer","admin"].includes(mode))return fail(404,"Unavailable");
 if(!isJsonAuthRequest(request)||!(mode==="admin"?isTrustedAdminOrigin(request):isSameOriginAuthRequest(request)))return fail(403,"Unavailable");
 const signal=AbortSignal.timeout(30000),headers={"Content-Type":"application/json"};
 const jar=await cookies(),cookie="employer_session";
 const settings={httpOnly:true,sameSite:"strict",secure:process.env.NODE_ENV==="production",path:"/api/recruitment/employer"};
 let body;
 try{body=await boundedJson(request.body,mode==="student"||mode==="employer"?740000:24000,signal);}catch{return fail(400,"Invalid form");}
 if(!body||typeof body.op!=="string"||"session" in body)return fail(400,"Invalid form");
 if(mode==="employer"){
  if(!["request","exchange","password","setPassword"].includes(body.op)){
   body.session=jar.get(cookie)?.value;
   if(!body.session&&body.op!=="logout")return fail(401,"Sign in");
   if(body.op==="logout"&&!body.session){
    const out=reply({success:true});out.cookies.set(cookie,"",{...settings,maxAge:0});return out;
   }
  }
 }else{
  const key=jar.get("tulinkup_token")?.value;
  if(!key)return fail(401,"Sign in");
  headers.Authorization="Bearer "+key;
 }
 try{
  const res=await fetch(new URL("/api/recruitment/"+mode,process.env.API_URL||"http://localhost:5001"),{
   headers,method:"POST",body:JSON.stringify(body),redirect:"error",cache:"no-store",signal});
  if(mode==="employer"&&(body.op==="logout"||body.op==="revokeAccess"&&res.ok)){
   const out=reply({success:true});out.cookies.set(cookie,"",{...settings,maxAge:0});return out;
  }
  if(!res.ok)return fail([400,401,403,404,409,428,429].includes(res.status)?res.status:503,"Unavailable");
  const value=await boundedJson(res.body,body.op==="resume"?740000:300000,signal);
  if(value?.success!==true)return fail(503,"Unavailable");
  if(mode==="employer"&&["exchange","password","setPassword"].includes(body.op)){
   if(!/^[a-f0-9]{64}$/.test(value.session||""))return fail(503,"Unavailable");
   const out=reply({success:true});out.cookies.set(cookie,value.session,{...settings,maxAge:3600});return out;
  }
  if("session" in value)return fail(503,"Unavailable");
  return reply(value);
 }catch{return fail(503,"Unavailable");}
}

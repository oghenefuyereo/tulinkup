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
  const {operation}=await params;
  if(!["apply","verify","review","demo","demos","setup","onboard","portal","board","link","campus","directory"].includes(operation))return fail(404,"Unavailable");
  const admin=operation==="directory"||operation==="link"||operation==="setup"||operation==="review"||operation==="demos";
  if(!isJsonAuthRequest(request)||!(admin?isTrustedAdminOrigin(request):isSameOriginAuthRequest(request)))return fail(403,"Request unavailable");
  const headers={"Content-Type":"application/json"};
  if(admin||operation==="campus"||operation==="board"){
    const token=(await cookies()).get("tulinkup_token")?.value;
    if(!token)return fail(401,"Sign in again");
    headers.Authorization="Bearer "+token;
  }
  const signal=AbortSignal.timeout(25000);
  let body;
  try{body=await boundedJson(request.body,operation==="onboard"?380000:operation==="campus"?740000:16000,signal);}catch{return fail(400,"Invalid form");}
  try{
    const portal=operation==="portal";
    const cookie="institution_portal";
    const settings={httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/api/institutions/portal"};
    if(portal){
      if(!body||typeof body.op!=="string"||"session" in body)return fail(400,"Invalid request");
      if(body.op==="exchange")return fail(403,"Use two-factor sign-in");
      if(!["request","password","begin","factor"].includes(body.op)){
        body.session=(await cookies()).get(cookie)?.value;
        if(!body.session)return fail(401,"Sign in again");
      }
    }
    const path=operation==="directory"?"/api/admin/institution-directory":operation==="link"?"/api/admin/institution-link":operation==="setup"?"/api/admin/institution-setup":operation==="demos"?"/api/admin/demos":admin?"/api/admin/partnerships":"/api/institutions/"+operation;
    const res=await fetch(new URL(path,process.env.API_URL||"http://localhost:5001"),{
      method:"POST",headers,body:JSON.stringify(body),redirect:"error",cache:"no-store",signal});
    if(!res.ok)return fail([400,401,403,404,409,429].includes(res.status)?res.status:503,"Request unavailable");
    const data=await boundedJson(res.body,portal&&(body.op==="peerRead"||body.op==="recruitment"&&body.payload?.op==="resume")?740000:300000,signal);
    if(data?.success!==true)return fail(503,"Unavailable");
    if(portal&&body.op==="factor"){
      if(typeof data.session!=="string"||!/^[0-9a-f]{64}$/.test(data.session))return fail(503,"Unavailable");
      const response=reply({success:true});
      response.cookies.set(cookie,data.session,{...settings,maxAge:body.remember===true?604800:3600});
      return response;
    }
    if(portal&&"session" in data)return fail(503,"Unavailable");
    const response=reply(data);
    if(portal&&body.op==="logout")response.cookies.set(cookie,"",{...settings,maxAge:0});
    return response;
  }catch{return fail(503,"Unavailable");}
}

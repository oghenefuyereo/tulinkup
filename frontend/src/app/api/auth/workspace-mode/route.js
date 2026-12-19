import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isSameOriginAuthRequest, isJsonAuthRequest } from "@/lib/authMutationSecurity";
import { isAccountMode } from "@/lib/accountModes.mjs";
export const dynamic = "force-dynamic";

function reply(status,payload) {
  return NextResponse.json(payload,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
export async function PUT(request) {
  if (!isSameOriginAuthRequest(request) || !isJsonAuthRequest(request)) return reply(403,{success:false});
  if (new URL(request.url).search) return reply(400,{success:false});
  const token=(await cookies()).get("tulinkup_token")?.value;
  if (!token) return reply(401,{success:false});
  try {
    const reader=request.body?.getReader();
    if (!reader) return reply(400,{success:false});
    let bytes=0;const chunks=[];
    const signal=AbortSignal.timeout(5000);
    const cancel=()=>{void reader.cancel().catch(()=>{});};
    signal.addEventListener("abort",cancel,{once:true});
    try {
      for (;;) {
        const {done,value}=await reader.read();signal.throwIfAborted();
        if(done)break;bytes+=value.byteLength;
        if(bytes>512){cancel();return reply(413,{success:false});}chunks.push(Buffer.from(value));
      }
    } finally {signal.removeEventListener("abort",cancel);reader.releaseLock();}
    let body;
    try {body=JSON.parse(Buffer.concat(chunks).toString("utf8"));} catch {return reply(400,{success:false});}
    if(!body||Array.isArray(body)||Object.keys(body).length!==1||!isAccountMode(body.mode))return reply(400,{success:false});
    const base=(process.env.API_URL||"http://localhost:5001").replace(/\/+$/,"");
    const response=await fetch(base+"/api/auth/workspace-mode",{method:"PUT",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({mode:body.mode}),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok)return reply([400,401,403].includes(response.status)?response.status:503,{success:false});
    const data=await response.json();
    if(data.success!==true||data.mode!==body.mode)return reply(502,{success:false});
    return reply(200,{success:true,mode:data.mode});
  } catch {return reply(503,{success:false});}
}

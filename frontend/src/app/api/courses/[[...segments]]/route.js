import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isSameOriginAuthRequest, isJsonAuthRequest } from "@/lib/authMutationSecurity";
import { courseProxyTarget } from "@/lib/coursesProxyRules.mjs";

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
async function boundedBytes(body,limit,signal) {
  if(!body)throw new Error("Missing file");
  const reader=body.getReader();let size=0;const chunks=[];
  const abort=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",abort,{once:true});
  try{
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();if(done)break;
      size+=value.byteLength;if(size>limit)throw new Error("File too large");
      chunks.push(value);
    }
    const result=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.byteLength;}
    return result;
  }finally{signal.removeEventListener("abort",abort);void reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function proxy(request, {params}) {
  if (process.env.NEXT_PUBLIC_COURSES_ENABLED !== "true") return fail(404,"Courses are not available.");
  const {segments} = await params;
  const target = courseProxyTarget(request.method,segments,new URL(request.url).searchParams);
  if (!target) return fail(400,"Invalid course request.");
  const token = (await cookies()).get("tulinkup_token")?.value;
  if (!token) return fail(401,"Please sign in.");
  const headers = {Accept:"application/json",Authorization:"Bearer "+token};
  let body;
  if (request.method !== "GET") {
    if (!isSameOriginAuthRequest(request)) return fail(403,"Request origin not permitted.");
    if(target.endsWith("/pdf")){
      const title=request.headers.get("x-course-material-title");
      if(request.headers.get("content-type")!=="application/pdf"||!title||title.length>1800)return fail(400,"A titled PDF is required.");
      try{
        body=await boundedBytes(request.body,3145728,AbortSignal.timeout(15000));
        headers["Content-Type"]="application/pdf";
        headers["X-Course-Material-Title"]=title;
      }catch{return fail(400,"PDF must be at most 3 MiB.");}
    }else{
      if (!isJsonAuthRequest(request)) return fail(400,"JSON is required.");
      try {
        const data = await boundedJson(request.body,65536,AbortSignal.timeout(10000));
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid body");
        body = JSON.stringify(data);
        headers["Content-Type"] = "application/json";
      } catch { return fail(400,"Invalid course request."); }
    }
  }
  try {
    const base = process.env.API_URL || "http://localhost:5001";
    const signal = AbortSignal.timeout(target.endsWith("/pdf")?45000:25000);
    const upstream = await fetch(new URL(target,base),{
      method:request.method, headers, body, signal, cache:"no-store", redirect:"error"
    });
    const data = await boundedJson(upstream.body,1048576,signal);
    if (upstream.ok && data?.success === true) return reply(data,upstream.status);
    const status = upstream.ok ? 503 : [400,401,403,404,409,410,412,422,429,503].includes(upstream.status) ? upstream.status : 503;
    // Explicit bounded messages; never pass raw provider or SQL errors.
    if(target==="/api/courses/portfolio"&&status===409)return fail(409,"This project changed. Refresh your portfolio.");
    if(target.endsWith("/publication")&&status===409&&data?.message==="Course approval is required before publishing.")return fail(409,"Submit the current draft for administrator approval before publishing.");
    const messages = {
      400:"Check the course information.",401:"Please sign in again.",
      403:"You do not have access to this action.",404:"Course not found.",
      409:"Refresh the course and check for overlapping sessions.",410:"This cohort is full or has started.",412:"End the live session before unpublishing.",
      422:"Check the description, modules, lessons and uploads. Schedule future sessions for live courses. Hybrid courses also need a ready video. Remove live dates from self-paced courses.",
      429:"Course limit reached or too many requests. Please try again later.",503:"Courses are temporarily unavailable. Refresh before retrying."
    };
    return fail(status,messages[status]);
  } catch { return fail(503,"Courses are temporarily unavailable. Refresh before retrying."); }
}
export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;

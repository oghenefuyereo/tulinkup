import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { isSameOriginAuthRequest, isJsonAuthRequest } from "@/lib/authMutationSecurity";
import { meetingProxyTarget } from "@/lib/meetingsProxyRules.mjs";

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
async function proxy(request, {params}) {
  if (process.env.NEXT_PUBLIC_MEETINGS_ENABLED !== "true") return fail(404,"Meetings are not available.");
  const {segments} = await params;
  const target = meetingProxyTarget(request.method,segments,new URL(request.url).searchParams);
  if (!target) return fail(400,"Invalid meeting request.");
  const token = (await cookies()).get("tulinkup_token")?.value;
  const publicStop=request.method==="POST"&&target==="/api/meetings/email-invitation/stop";
  if (!token&&!publicStop) return fail(401,"Please sign in.");
  const headers = {Accept:"application/json",...(token&&!publicStop?{Authorization:"Bearer "+token}:{})};
  let body;
  if (request.method !== "GET") {
    if (!isSameOriginAuthRequest(request)) return fail(403,"Request origin not permitted.");
    if (!isJsonAuthRequest(request)) return fail(400,"JSON is required.");
    try {
      const data = await boundedJson(request.body,16384,AbortSignal.timeout(10000));
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid body");
      body = JSON.stringify(data);
      headers["Content-Type"] = "application/json";
    } catch { return fail(400,"Invalid meeting request."); }
  }
  try {
    const base = process.env.API_URL || "http://localhost:5001";
    const signal = AbortSignal.timeout(20000);
    const upstream = await fetch(new URL(target,base),{
      method:request.method, headers, body, signal, cache:"no-store", redirect:"error"
    });
    const data = await boundedJson(upstream.body,1048576,signal);
    if (upstream.ok && data?.success === true) return reply(data,upstream.status);
    const status = upstream.ok ? 503 : [400,401,403,404,409,429,503].includes(upstream.status) ? upstream.status : 503;
    // Explicit bounded messages; never pass raw provider or SQL errors.
    const messages = {
      400:"Check the meeting information.",401:"Please sign in again.",
      403:"You do not have access to this action.",404:"Meeting or booking page not found.",
      409:"This action or time is no longer available. Refresh and try again.",
      429:"Too many requests. Please try again shortly.",503:"Meetings are temporarily unavailable. Refresh before retrying."
    };
    return fail(status,messages[status]);
  } catch { return fail(503,"Meetings are temporarily unavailable. Refresh before retrying."); }
}
export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;

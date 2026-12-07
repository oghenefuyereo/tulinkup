import { NextResponse } from "next/server";
import { cookies } from "next/headers";
export const dynamic = "force-dynamic";
const reply=(body,status)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(request,{params}) {
  const {tutorUserId:id}=await params;
  if (!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||new URL(request.url).search) return reply({success:false},400);
  const token=(await cookies()).get("tulinkup_token")?.value;
  if(!token) return reply({success:false},401);
  try {
    const res=await fetch(`${(process.env.API_URL||"http://localhost:5001").replace(/\/+$/,"")}/api/admin/tutor-background-review/${id}`,{headers:{Authorization:`Bearer ${token}`},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!res.ok) return reply({success:false},[400,401,403,404,503].includes(res.status)?res.status:503);
    const data=await res.json(), v=data.review;
    const statuses=["pending","under_review","verified","rejected","requires_resubmission","expired","revoked"];
    const dates=["submitted_at","reviewed_at","verified_at","expires_at"];
    if(data.success!==true||v?.provider!=="manual"||v.environment!=="test"||v.eligibleForLiveApproval!==false||!Array.isArray(v.history)||v.history.length>100||!v.history.every(row=>row&&statuses.includes(row.status)&&dates.every(k=>row[k]===null||(typeof row[k]==="string"&&Number.isFinite(Date.parse(row[k])))))) return reply({success:false},503);
    if(!v.history.every(row=>typeof row.evidence_code==="string"&&row.evidence_code.length<=128&&Array.isArray(row.events)&&row.events.length<=20&&row.events.every(e=>e&&typeof e.event_type==="string"&&e.event_type.length<=100&&typeof e.created_at==="string"&&Number.isFinite(Date.parse(e.created_at))&&[e.previous_status,e.new_status].every(x=>x===null||statuses.includes(x))))) return reply({success:false},503);
    return reply({success:true,review:{provider:"manual",environment:"test",eligibleForLiveApproval:false,history:v.history.map(row=>({status:row.status,evidence_code:row.evidence_code,events:row.events.map(e=>({event_type:e.event_type,created_at:e.created_at,previous_status:e.previous_status,new_status:e.new_status})),...Object.fromEntries(dates.map(k=>[k,row[k]]))}))}},200);
  } catch {return reply({success:false},503);}
}

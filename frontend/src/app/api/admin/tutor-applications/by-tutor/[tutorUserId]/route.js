import { NextResponse } from "next/server";
import { cookies } from "next/headers";
export const dynamic = "force-dynamic";
const keys = ["experience", "motivation", "teachingApproach", "professionalBoundaries", "safeguarding"];
const reply = (data, status=200) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
export async function GET(request, {params}) {
  try {
    const {tutorUserId:id}=await params;
    if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id)>9223372036854775807n || new URL(request.url).search) return reply({success:false},400);
    const token=(await cookies()).get("tulinkup_token")?.value;
    if (!token) return reply({success:false},401);
    const base=(process.env.API_URL || "http://localhost:5001").replace(/\/+$/, "");
    const res=await fetch(base+"/api/admin/tutor-applications/by-tutor/"+id,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    if (!res.ok) return reply({success:false},[400,401,403,404,429,503].includes(res.status)?res.status:502);
    const data=await res.json(); const a=data.application;
    if(data.success!==true || !a || (typeof a.id!=="string" || !/^[1-9][0-9]{0,18}$/.test(a.id) || BigInt(a.id)>9223372036854775807n) || a.tutor_user_id!==id || a.environment!=="live" || !["submitted","under_review","information_required","superseded","resubmitted","rejected"].includes(a.status) || (!Number.isInteger(a.write_version)||a.write_version<1||a.write_version>2147483647) || a.declared!==true || !Number.isSafeInteger(a.revision) || a.revision<1 || a.questionnaire_version!==1 || typeof a.submitted_at!=="string" || !Number.isFinite(Date.parse(a.submitted_at)) || !a.answers || !keys.every(k=>typeof a.answers[k]==="string" && a.answers[k].trim() && a.answers[k].length<=2000)) return reply({success:false},502);
    return reply({success:true,application:{id:a.id,write_version:a.write_version,status:a.status,revision:a.revision,submitted_at:a.submitted_at,declared:a.declared,answers:Object.fromEntries(keys.map(k=>[k,a.answers[k]]))}});
  } catch { return reply({success:false},503); }
}

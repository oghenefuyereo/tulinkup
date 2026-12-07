import { NextResponse } from "next/server";
import { cookies } from "next/headers";
export const dynamic = "force-dynamic";
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const fields=["display_name","title","location","biography","qualifications","experience","availability_status","approval_status"];
export async function GET(request,{params}) {
  try {
    const {tutorUserId:id}=await params;
    if (!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||new URL(request.url).search) return reply({success:false},400);
    const token=(await cookies()).get("tulinkup_token")?.value;
    if (!token) return reply({success:false},401);
    const base=(process.env.API_URL||"http://localhost:5001").replace(/\/+$/, "");
    const res=await fetch(base+"/api/admin/tutor-profile-review/"+id,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!res.ok) return reply({success:false},[400,401,403,404,429,503].includes(res.status)?res.status:502);
    const data=await res.json(), p=data.profile;
    if(data.success!==true||!p||String(p.user_id)!==id||!fields.every(k=>p[k]===null||typeof p[k]==="string")||!Array.isArray(p.subjects)||!p.subjects.every(v=>typeof v==="string")) return reply({success:false},502);
    return reply({success:true,profile:{...Object.fromEntries(fields.map(k=>[k,p[k]])),subjects:p.subjects,hourly_rate:typeof p.hourly_rate==="string"||typeof p.hourly_rate==="number"?String(p.hourly_rate):null}});
  } catch {return reply({success:false},503);}
}

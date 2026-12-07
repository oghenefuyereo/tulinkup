import {NextResponse} from "next/server";
import {cookies} from "next/headers";
export const dynamic="force-dynamic";
const reply=(body,status)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
const date=v=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export async function GET(request,{params}){
 const {applicationId:id}=await params;
 if(typeof id!=="string"||!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||new URL(request.url).search)return reply({success:false},400);
 const token=(await cookies()).get("tulinkup_token")?.value;
 if(!token)return reply({success:false},401);
 try{
 const res=await fetch(`${(process.env.API_URL||"http://localhost:5001").replace(/\/+$/,"")}/api/admin/tutor-applications/${id}/review-history`,{headers:{Authorization:`Bearer ${token}`},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(!res.ok)return reply({success:false},[400,401,403,404,409].includes(res.status)?res.status:503);
 const data=await res.json(),h=data.history;
 if(data.success!==true||h?.environment!=="live"||!Number.isInteger(h.revision)||h.revision<1||!Array.isArray(h.notes)||h.notes.length>50||!Array.isArray(h.events)||h.events.length>100||typeof h.moreNotes!=="boolean"||typeof h.moreEvents!=="boolean"||!h.notes.every(n=>typeof n?.private_notes==="string"&&n.private_notes.length<=10000&&date(n.created_at))||!h.events.every(e=>typeof e?.event_type==="string"&&e.event_type.length<=80&&date(e.created_at)))return reply({success:false},503);
 return reply({success:true,history:{revision:h.revision,notes:h.notes.map(n=>({private_notes:n.private_notes,created_at:n.created_at})),events:h.events.map(e=>({event_type:e.event_type,created_at:e.created_at})),moreNotes:h.moreNotes,moreEvents:h.moreEvents}},200);
 }catch{return reply({success:false},503);}
}

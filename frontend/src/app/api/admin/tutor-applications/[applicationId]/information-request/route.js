import { NextResponse } from "next/server";
import { cookies } from "next/headers";
export const dynamic="force-dynamic";
const reply=(body,status)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});
export async function POST(request,{params}) {
 const {applicationId:id}=await params;
 const url=new URL(request.url);
 if(!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||url.search) return reply({success:false},400);
 if(request.headers.get("origin")!==new URL(process.env.APP_ORIGIN||request.url).origin || (request.headers.has("sec-fetch-site")&&request.headers.get("sec-fetch-site")!=="same-origin")) return reply({success:false},403);
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json") return reply({success:false},400);
 const token=(await cookies()).get("tulinkup_token")?.value;
 if(!token)return reply({success:false},401);
 let body;
 try {
 const reader=request.body.getReader(); const decoder=new TextDecoder("utf-8",{fatal:true}); let size=0,raw="";
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536){await reader.cancel();return reply({success:false},413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();body=JSON.parse(raw);
 }catch{return reply({success:false},400);}
 if(!body||Object.getPrototypeOf(body)!==Object.prototype||Object.keys(body).length!==2||typeof body.feedback!=="string"||!body.feedback.trim()||body.feedback.length>4000||body.feedback.includes("\u0000"))return reply({success:false},400);
 if(!Number.isInteger(body.expectedVersion)||body.expectedVersion<1||body.expectedVersion>=2147483647)return reply({success:false},400);
 try{const res=await fetch(`${(process.env.API_URL||"http://localhost:5001").replace(/\/+$/,"")}/api/admin/tutor-applications/${id}/information-request`,{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({feedback:body.feedback,expectedVersion:body.expectedVersion}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
 if(res.status!==201)return reply({success:false},[400,401,403,404,409].includes(res.status)?res.status:503);
 const data=await res.json();return data.success===true&&data.requested===true?reply({success:true,requested:true},201):reply({success:false},503);
 }catch{return reply({success:false},503);}
}

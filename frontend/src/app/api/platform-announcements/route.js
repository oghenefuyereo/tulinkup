import {NextResponse} from "next/server";
import {cookies} from "next/headers";
import {isTrustedAdminOrigin} from "@/lib/adminMutationSecurity";
import {normalizeAnnouncementBody} from "@/lib/announcementForm.mjs";
export const dynamic="force-dynamic";
const reply=(data,status)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const fail=(status,message)=>reply({success:false,message},status);
async function bounded(body,limit,signal){
 if(!body)throw Error("Body required");
 const reader=body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let n=0,s="";
 const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener("abort",abort,{once:true});
 try{for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit)throw Error("Too large");s+=decoder.decode(value,{stream:true});}return JSON.parse(s+decoder.decode());}
 finally{signal.removeEventListener("abort",abort);void reader.cancel().catch(()=>{});reader.releaseLock();}
}

async function forward(method,token,body,offset){
 try{
  const signal=AbortSignal.timeout(25000);
  const target="/api/platform-announcements"+(method==="POST"?"/admin":"?offset="+offset);
  const response=await fetch(new URL(target,process.env.API_URL||"http://localhost:5001"),{method,headers:{Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),signal,cache:"no-store",redirect:"error"});
  const data=await bounded(response.body,1048576,signal);
  if(response.ok&&data?.success===true)return reply(data,response.status);
  const status=[400,401,403,404,409,429].includes(response.status)?response.status:503;
  return fail(status,({400:"The server rejected the announcement. Check the publication date, optional links and message, then try again.",401:"Sign in again.",403:"Access denied.",404:"Announcement unavailable.",409:"Announcement changed. Refresh before retrying.",429:"Try again later.",503:"Announcements temporarily unavailable."})[status]);
 }catch{return fail(503,"Announcements temporarily unavailable.");}
}
export async function GET(request){
 const query=new URL(request.url).searchParams,offset=query.get("offset")??"0";
 if(query.size>1||[...query.keys()].some(k=>k!=="offset")||! /^(0|[1-9]\d{0,5})$/.test(offset)||Number(offset)>100000)return fail(400,"Invalid offset.");
 const token=(await cookies()).get("tulinkup_token")?.value;
 return forward("GET",token,null,offset);
}
export async function POST(request){
 if(!isTrustedAdminOrigin(request))return fail(403,"Request origin not permitted.");
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return fail(400,"JSON required.");
 const token=(await cookies()).get("tulinkup_token")?.value;
 if(!token)return fail(401,"Sign in again.");
 let body;
 try{body=await bounded(request.body,16384,AbortSignal.timeout(10000));if(!body||typeof body!=="object"||Array.isArray(body))throw Error("Invalid request");}
 catch{return fail(400,"Invalid announcement request.");}
 try{body=normalizeAnnouncementBody(body);}
 catch(error){return fail(400,error?.name==="AnnouncementValidationError"?error.message:"Invalid announcement request.");}
 return forward("POST",token,body);
}

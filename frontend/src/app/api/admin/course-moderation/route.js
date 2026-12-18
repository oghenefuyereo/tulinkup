import {NextResponse} from "next/server";
import {cookies} from "next/headers";
import {isTrustedAdminOrigin} from "@/lib/adminMutationSecurity";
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
export async function POST(request){
 if(process.env.NEXT_PUBLIC_COURSES_ENABLED!=="true")return fail(404,"Courses unavailable.");
 if(!isTrustedAdminOrigin(request))return fail(403,"Request origin not permitted.");
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return fail(400,"JSON required.");
 const token=(await cookies()).get("tulinkup_token")?.value;
 if(!token)return fail(401,"Sign in again.");
 let body;
 try{body=await bounded(request.body,16384,AbortSignal.timeout(10000));if(!body||typeof body!=="object"||Array.isArray(body))throw Error("Invalid request");}
 catch{return fail(400,"Invalid moderation request.");}
 try{
  const signal=AbortSignal.timeout(25000);
  const response=await fetch(new URL("/api/admin/course-moderation",process.env.API_URL||"http://localhost:5001"),{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(body),signal,cache:"no-store",redirect:"error"});
  const data=await bounded(response.body,1048576,signal);
  if(response.ok&&data?.success===true)return reply(data,response.status);
  const status=[400,401,403,404,409,412,429,503].includes(response.status)?response.status:503;
  const messages={400:"Check moderation information.",401:"Sign in again.",403:"Super Administrator access and a current MFA session are required.",404:"Course unavailable.",409:"The course or report changed. Refresh before retrying.",412:"End the active live class before removing this course.",429:"Too many requests.",503:"Course moderation is temporarily unavailable."};
  return fail(status,messages[status]);
 }catch{return fail(503,"Course moderation is temporarily unavailable.");}
}

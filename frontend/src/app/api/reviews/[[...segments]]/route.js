import {NextResponse} from "next/server";
import {cookies} from "next/headers";
import {isSameOriginAuthRequest,isJsonAuthRequest} from "@/lib/authMutationSecurity";
import {isTrustedAdminOrigin} from "@/lib/adminMutationSecurity";
export const dynamic="force-dynamic";
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
const fail=(status,message)=>reply({success:false,message},status);
async function bounded(stream,max,signal){
 if(!stream)throw Error("Missing body");
 const reader=stream.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let size=0,body="";
 const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener("abort",abort,{once:true});
 try{for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error("Too large");body+=decoder.decode(value,{stream:true});}signal.throwIfAborted();return JSON.parse(body+decoder.decode());}
 finally{signal.removeEventListener("abort",abort);void reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function proxy(request,{params}){
 const {segments=[]}=await params;
 let target="/api/reviews",body,headers={Accept:"application/json"};
 if(request.method==="GET"){
  if(segments.length!==2||segments[0]!=="tutor"||!(/^[1-9]\d{0,18}$/.test(segments[1])))return fail(400,"Invalid tutor.");
  const offset=new URL(request.url).searchParams.get("offset")||"0";
  if(!/^\d{1,6}$/.test(offset))return fail(400,"Invalid page.");
  target+="/tutor/"+segments[1]+"?offset="+offset;
 }else{
  if(segments.length||!isSameOriginAuthRequest(request)||!isJsonAuthRequest(request))return fail(403,"Request origin or format not permitted.");
  const token=(await cookies()).get("tulinkup_token")?.value;
  if(!token)return fail(401,"Sign in again.");
  let data;
  try{data=await bounded(request.body,8192,AbortSignal.timeout(10000));if(!data||typeof data!=="object"||Array.isArray(data))throw Error("Invalid body");}
  catch{return fail(400,"Invalid review request.");}
  if(["admin_list","hide","restore","dismiss"].includes(data.action)&&!isTrustedAdminOrigin(request))return fail(403,"Administrator origin not permitted.");
  headers={...headers,Authorization:"Bearer "+token,"Content-Type":"application/json"};body=JSON.stringify(data);
 }
 try{
  const signal=AbortSignal.timeout(25000);
  const res=await fetch(new URL(target,process.env.API_URL||"http://localhost:5001"),{method:request.method,headers,body,signal,cache:"no-store",redirect:"error"});
  const data=await bounded(res.body,1048576,signal);
  if(res.ok&&data?.success===true)return reply(data,res.status);
  const status=[400,401,403,404,409,429,503].includes(res.status)?res.status:503;
  return fail(status,({400:"Check review information.",401:"Sign in again.",403:"Review access denied.",404:"Review unavailable.",409:"Session changed. Refresh before retrying.",429:"Too many requests."})[status]||"Reviews temporarily unavailable.");
 }catch{return fail(503,"Reviews temporarily unavailable.");}
}
export const GET=proxy;
export const POST=proxy;

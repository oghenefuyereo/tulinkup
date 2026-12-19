import {cookies} from "next/headers";
import {isTrustedAdminOrigin} from "@/lib/adminMutationSecurity";
export const dynamic="force-dynamic";
const reply=(body,status)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
async function forward(request,method,path,body){
 const token=(await cookies()).get("tulinkup_token")?.value;
 if(method==="POST"&&!token)return reply({success:false,message:"Sign in to continue."},401);
 try{
  const response=await fetch(new URL("/api/sharing"+path,process.env.API_URL||"http://localhost:5001"),{
   method,headers:{Accept:"application/json",...(token?{Authorization:"Bearer "+token}:{}),...(body?{"Content-Type":"application/json"}:{})},
   ...(body?{body}:{}),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)
  });
  return reply(await response.json(),response.status);
 }catch{return reply({success:false,message:"Sharing temporarily unavailable."},503);}
}
export async function GET(request){
 const query=new URL(request.url).searchParams,kind=query.get("kind"),id=query.get("id");
 if(query.size!==2||!kind||!id||! /^[a-z]+$/.test(kind)||! /^[a-f0-9-]{1,36}$/.test(id))return reply({success:false,message:"Invalid link."},400);
 return forward(request,"GET","/target/"+kind+"/"+id);
}
export async function POST(request){
 if(request.headers.get("origin")!==new URL(request.url).origin||request.headers.get("sec-fetch-site")==="cross-site")return reply({success:false,message:"Request origin not permitted."},403);
 if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return reply({success:false,message:"JSON required."},415);
 try{
  const reader=request.body.getReader();let size=0;const decoder=new TextDecoder("utf-8",{fatal:true});let body="";
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();throw Error("Too large");}body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}
  finally{reader.releaseLock();}
  const data=JSON.parse(body);
  if(new URL(request.url).searchParams.size!==0)return reply({success:false,message:"Invalid request."},400);
  if(data?.admin===true&&!isTrustedAdminOrigin(request))return reply({success:false,message:"Administrator origin not permitted."},403);
  return forward(request,"POST",data?.admin===true?"/admin":"",JSON.stringify(data?.admin===true?data.request:data));
 }catch{return reply({success:false,message:"Invalid sharing request."},400);}
}

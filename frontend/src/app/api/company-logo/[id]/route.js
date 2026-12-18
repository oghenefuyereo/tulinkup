import {validId} from "@/lib/jobLinks.mjs";
export const dynamic="force-dynamic";
export async function GET(request,{params}){
 const {id}=await params;
 if(!validId(id))return new Response(null,{status:404});
 const url=new URL("/api/recruitment/public/logo/"+id,process.env.API_URL||"http://localhost:5001");
 const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
 if(!r.ok||r.headers.get("content-type")!=="image/webp")return new Response(null,{status:r.status===404?404:503});
 return new Response(r.body,{headers:{"Content-Type":"image/webp","X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store"}});
}

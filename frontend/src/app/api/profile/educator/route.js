import { cookies } from "next/headers";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export async function GET() {
  const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  try {
    const token=(await cookies()).get("tulinkup_token")?.value;
    if(!token)return reply({error:"Log in required."},401);
    const base=(process.env.API_URL||"http://localhost:5001").replace(/\/+$/,"");
    const result=await fetch(base+"/api/profile/educator",{headers:{Authorization:"Bearer "+token},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!result.ok)return reply({error:"Educator profile unavailable."},result.status===403?403:502);
    const data=await result.json();
    return reply({profile:data.profile??null});
  } catch {return reply({error:"Educator profile unavailable."},502);}
}

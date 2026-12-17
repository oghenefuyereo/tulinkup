import {notFound} from "next/navigation";
export const dynamic="force-dynamic";
export const metadata={title:"Verify a certificate | TuLinkUp",robots:{index:false,follow:false},referrer:"no-referrer"};
export default async function Verify({params}){
  const {id}=await params;
  if(process.env.NEXT_PUBLIC_COURSES_ENABLED!=="true"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))notFound();
  let cert;
  try{
    const url=new URL("/api/verify-course/"+id,process.env.API_URL||"http://localhost:5001");
    const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
    if(response.ok)cert=(await response.json()).certificate;
    else if(response.status!==404)throw new Error("Unavailable");
  }catch{return <main className="mx-auto max-w-xl p-8">Verification is temporarily unavailable. Please try again later.</main>;}
  return <main className="mx-auto my-12 max-w-2xl space-y-4 rounded-xl border border-t-8 border-slate-200 border-t-[#ecc01b] bg-white p-8 text-[#173472]">
    {cert&&cert.id===id.toLowerCase()?<>
      <p className="font-bold text-emerald-800">Verified by TuLinkUp</p>
      <h1 className="text-3xl font-bold">Certificate of completion</h1>
      <p className="break-words text-xl"><strong>{cert.name}</strong> completed <strong>{cert.title}</strong>.</p>
      <p>Issued {new Date(cert.issuedAt).toLocaleDateString("en-CA",{dateStyle:"long",timeZone:"UTC"})}</p>
      <p className="break-all text-sm">Certificate ID · {cert.id}</p>
    </>:<><h1 className="text-2xl font-bold">Certificate unavailable</h1><p>This certificate is private or the link is invalid.</p></>}
  </main>;
}

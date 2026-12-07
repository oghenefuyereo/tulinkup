"use client";
import { useEffect,useState } from "react";
const labels={display_name:"Display name",title:"Professional title",location:"Location",biography:"Biography",qualifications:"Educational qualifications",experience:"Teaching experience",availability_status:"Availability",approval_status:"Current profile approval",hourly_rate:"Hourly rate (CAD)"};
export default function AdminTutorProfessionalProfile({tutorId}) {
  const [result,setResult]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      try {
        const res=await fetch("/api/admin/tutor-profile-review/"+encodeURIComponent(tutorId),{cache:"no-store",signal:controller.signal});
        const data=res.ok?await res.json():null;
        if(!controller.signal.aborted)setResult({id:tutorId,status:res.status,profile:data?.profile});
      } catch {if(!controller.signal.aborted)setResult({id:tutorId,status:503});}
    }
    void load(); return ()=>controller.abort();
  },[tutorId]);
  const current=result?.id===tutorId?result:null;
  if(!current)return <p role="status">Loading professional profile...</p>;
  if(current.status!==200||!current.profile)return <p role="status">{current.status===404?"No professional profile found.":[401,403].includes(current.status)?"Profile review access denied.":"Profile review unavailable."}</p>;
  const profile=current.profile;
  return <dl className="mt-3 grid gap-3">{Object.entries(labels).map(([key,label])=><div key={key}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap break-words">{profile[key]||"Not provided"}</dd></div>)}<div><dt className="font-semibold">Subjects</dt><dd>{profile.subjects.join(", ")||"Not provided"}</dd></div></dl>;
}

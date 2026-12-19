"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import TutorApplicationDraft from "./TutorApplicationDraft";
import { ProfileForm } from "./ProfileForm";
import { COURSES_ENABLED } from "@/lib/coursesClient";

export default function EducatorActivation({user,refreshUser}) {
  const [profile,setProfile]=useState(undefined);
  const [failed,setFailed]=useState(false);
  const [retry,setRetry]=useState(0);
  const status=user.educatorApplicationStatus;
  useEffect(()=>{
    if(!status)return;
    const controller=new AbortController();
    async function load(){
      setFailed(false);
      try {
        const response=await fetch("/api/profile/educator",{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error("Unavailable");
        const data=await response.json();
        if(!controller.signal.aborted)setProfile(data.profile);
      } catch {if(!controller.signal.aborted)setFailed(true);}
    }
    void load();
    return ()=>controller.abort();
  },[status,retry]);
  return <section className="space-y-4 rounded-2xl border border-[#e3e7ef] bg-white p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-extrabold text-[#173472]">{user.educatorApproved?"Educator access approved":"Apply for educator access"}</h2>
        <p className="mt-2 text-sm text-[#566680]">Keep your learner account and apply to create courses. Submit the application and professional profile for administrative review. Tutoring and group-class hosting are not enabled by course approval.</p></div>
      <button className="btn-secondary" type="button" onClick={()=>void refreshUser()}>Refresh status</button>
    </div>
    {user.educatorApproved&&COURSES_ENABLED&&<Link className="btn-primary inline-flex" href="/courses">Create and manage courses</Link>}
    <TutorApplicationDraft courseOnly onChanged={refreshUser}/>
    {status&&user.educatorApproved&&<p className="text-sm text-[#566680]">Your reviewed educator profile is locked while course access is approved. Contact support for changes.</p>}
    {status&&!user.educatorApproved&&<section className="border-t border-[#e3e7ef] pt-4">
      <h3 className="font-bold text-[#173472]">Educator professional profile</h3>
      <p className="my-2 text-sm text-[#566680]">Complete your teaching information for the administrator. This does not replace your learner profile or publish a tutoring listing.</p>
      {failed?<p role="alert">Unable to load your educator profile. <button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>:profile===undefined?<p role="status">Loading profile…</p>:<ProfileForm user={user} profile={profile} educatorOnly/>}
    </section>}
  </section>;
}

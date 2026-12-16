"use client";

import {useCallback,useEffect,useState} from "react";
import Link from "next/link";
import {useAuth} from "@/context/AuthContext";
import {MEETINGS_ENABLED,canUseMeetings,meetingRequest} from "@/lib/meetingsClient";

export const fieldClass="w-full rounded-xl border border-[#dbe2ee] bg-white px-3 py-2.5 text-sm text-[#17233d] focus:outline-none focus:ring-2 focus:ring-[#26469b]";
export const panelClass="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6";
export const muted="text-sm text-[#68758c]";
export const titleClass="text-xl font-extrabold text-[#173472]";
export const durations=[15,30,45,60,75,90,105,120];
export function Field({label,children}) {
  return <label className="grid gap-1.5 text-sm font-semibold text-[#263853]">{label}{children}</label>;
}
export function ErrorNotice({message}) {
  return message ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-800">{message}</p> : null;
}
export function Notice({children}) {
  return <p role="status" className="rounded-xl bg-[#edf1fa] px-3 py-2.5 text-sm text-[#173472]">{children}</p>;
}
export function MeetingGate({children}) {
  const {user,loading}=useAuth();
  if (!MEETINGS_ENABLED) return <section className={panelClass}><h1 className={titleClass}>Meetings</h1><p className={muted}>Meetings are not available.</p></section>;
  if (loading) return <Notice>Loading your account…</Notice>;
  if (!user) return <section className={panelClass}><h1 className={titleClass}>Meetings</h1><p className="my-3 text-sm">Sign in to host, book or join meetings. If you opened a booking link, reopen it after signing in.</p><Link href="/login" className="btn-primary">Sign in</Link></section>;
  if (!canUseMeetings(user)) return <section className={panelClass}><h1 className={titleClass}>Meetings</h1><p className="my-3 text-sm">{["student","tutor"].includes(user.role) ? "Verify your email to use Meetings." : "Meetings are available to student and tutor accounts."}</p><Link href={["student","tutor"].includes(user.role) ? "/verify-email" : "/"} className="btn-secondary">Continue</Link></section>;
  return <div key={String(user.id)}>{children}</div>;
}
export function MeetingHeading({title,description,back="/meetings",children}) {
  return <div className={panelClass}>
    {back && <Link href={back} className="mb-3 inline-block text-sm font-semibold text-[#26469b]">← Meetings</Link>}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h1 className="break-words text-2xl font-extrabold tracking-tight text-[#173472] sm:text-3xl">{title}</h1>{description && <p className="mt-2 text-sm text-[#68758c]">{description}</p>}</div>
      {children}
    </div>
  </div>;
}
export function useMeetingData(path) {
  const [revision,setRevision]=useState(0);
  const [state,setState]=useState(null);
  const key=path === null ? null : path+"#"+revision;
  useEffect(()=>{
    if (path === null) return;
    const controller=new AbortController();
    meetingRequest(path,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])})
      .then(data=>{if (!controller.signal.aborted) setState({key,data});})
      .catch(error=>{if (!controller.signal.aborted) setState({key,error:error.message,status:error.status});});
    return ()=>controller.abort();
  },[path,key]);
  const refresh=useCallback(()=>setRevision(v=>v+1),[]);
  return {...(state?.key === key ? state : {}),loading:path!==null && state?.key!==key,refresh};
}
export function DurationSelect({value,onChange}) {
  return <select className={fieldClass} value={value} onChange={e=>onChange(Number(e.target.value))}>
    {durations.map(n=><option key={n} value={n}>{n} minutes</option>)}
  </select>;
}
export function Status({status}) {
  return <span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize "+(status==="live"||status==="accepted"?"bg-emerald-50 text-emerald-800":status==="invited"?"bg-amber-50 text-amber-800":"bg-[#edf1fa] text-[#173472]")}>{status==="invited"?"Invitation":status}</span>;
}

"use client";

import {useState,useSyncExternalStore} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useAuth} from "@/context/AuthContext";
import {MEETINGS_INVITATIONS_ENABLED,canUseMeetings,meetingRequest} from "@/lib/meetingsClient";
import {panelClass,titleClass,muted,ErrorNotice,Notice} from "./MeetingUI";

function subscribe(listener){
  window.addEventListener("hashchange",listener);
  return ()=>window.removeEventListener("hashchange",listener);
}
function readHash(){return window.location.hash;}
function serverHash(){return "";}
export default function MeetingInvitationPage(){
  const hash=useSyncExternalStore(subscribe,readHash,serverHash);
  const token=/^#token=([a-f0-9]{64})$/.exec(hash)?.[1];
  const {user,loading}=useAuth();
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function accept(){
    if(busy||!token)return;
    setBusy(true);setError("");
    try{
      const result=await meetingRequest("/invitation-links/redeem",{method:"POST",body:{token}});
      if(!/^[a-f0-9-]{36}$/.test(result.meetingId))throw new Error("Unable to open the meeting.");
      router.replace("/meetings/"+result.meetingId);
    }catch(err){setError(err.status===404?"This invitation is unavailable. Check that you are signed in with the intended email address, or ask the host for a new link.":err.message);setBusy(false);}
  }
  return <section className={panelClass+" mx-auto max-w-xl space-y-4"}>
    <h1 className={titleClass}>Meeting invitation</h1>
    {!MEETINGS_INVITATIONS_ENABLED?<p className={muted}>Meeting invitations are not available.</p>:
      !token?<p className={muted}>Open the complete invitation link provided by the host.</p>:
      loading?<Notice>Loading your account…</Notice>:
      !user?<><p className={muted}>Sign in or create a free account in a new tab, then return here. If invited by email, use that email address.</p>
        <div className="flex flex-wrap gap-2"><Link href="/login" target="_blank" rel="noopener noreferrer" className="btn-primary">Sign in</Link><Link href="/register" target="_blank" rel="noopener noreferrer" className="btn-secondary">Create account</Link></div>
        <button className="btn-secondary" onClick={()=>window.location.reload()}>Continue after signing in</button></>:
      !canUseMeetings(user)?<><p className={muted}>{["student","tutor"].includes(user.role)?"Verify your email before accepting the invitation.":"A verified student or tutor account is required."}</p>
        {["student","tutor"].includes(user.role)&&<Link className="btn-primary" href="/verify-email" target="_blank" rel="noopener noreferrer">Verify email</Link>}
        <button className="btn-secondary" onClick={()=>window.location.reload()}>Refresh account</button></>:
      <><p className={muted}>You are signed in. Accepting this invitation adds you to the meeting if it is still available. You can decline by closing this page.</p>
        <ErrorNotice message={error}/><button className="btn-primary" disabled={busy} onClick={accept}>{busy?"Opening meeting…":"Accept invitation"}</button></>}
    <Link href="/meetings" className="block text-sm font-semibold text-[#26469b]">Go to Meetings</Link>
  </section>;
}

"use client";

import {useEffect,useState} from "react";
import {meetingDate,meetingRequest} from "@/lib/meetingsClient";
import {Field,fieldClass,panelClass,titleClass,muted,ErrorNotice,Notice,useMeetingData} from "./MeetingUI";

export default function MeetingInvitationLinks({meetingId}){
  const path="/"+meetingId+"/invitation-links";
  const data=useMeetingData(path);
  const [email,setEmail]=useState("");
  const [link,setLink]=useState(null);
  const [busy,setBusy]=useState(false);
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),30000);
    return ()=>clearInterval(timer);
  },[]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  async function action(suffix,method,body){
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{
      const result=await meetingRequest(path+suffix,{method,body});
      if(method==="DELETE"){
        if(link?.invitationId===result.invitationId)setLink(null);
        setNotice("Invitation revoked. Existing participants keep their access.");
      }else if(body.kind==="share"){
        setLink(result);
        setNotice("Your new link is ready.");
      }else{
        setEmail("");
        setNotice("Invitation request processed. Eligible recipients will receive an email.");
      }
      data.refresh();
    }catch(err){setError(err.message);data.refresh();}
    finally{setBusy(false);}
  }
  async function copy(){
    try{await navigator.clipboard.writeText(link.invitationUrl);setNotice("Invitation link copied.");}
    catch{setNotice("Select the link and copy it manually.");}
  }
  const activeShare=data.data?.invitations?.some(i=>i.kind==="share"&&!i.revokedAt&&Date.parse(i.expiresAt)>now);
  return <section className={panelClass+" space-y-5"}>
    <div><h2 className={titleClass}>Invite people</h2><p className={muted+" mt-1"}>Recipients can sign in or create a free verified TuLinkUp account to join.</p></div>
    <ErrorNotice message={error||data.error}/>{notice&&<Notice>{notice}</Notice>}
    <div className="space-y-3 border-b border-[#e3e7ef] pb-5">
      <h3 className="text-sm font-bold text-[#173472]">Share invitation link</h3>
      <button type="button" disabled={busy||data.loading} className="btn-secondary" onClick={()=>{
        if(!activeShare||window.confirm("Replace the existing share link? The old link will stop working."))void action("","POST",{kind:"share"});
      }}>{activeShare?"Create replacement link":"Create invitation link"}</button>
      {link&&<div className="space-y-2">
        <Field label="Invitation link"><input readOnly className={fieldClass} value={link.invitationUrl} onFocus={e=>e.target.select()}/></Field>
        <div className="flex flex-wrap items-center gap-2"><button type="button" className="btn-primary" onClick={copy}>Copy link</button><span className={muted}>Expires {meetingDate(link.expiresAt)}</span></div>
      </div>}
      <p className={muted}>Anyone with the link may accept while space is available. Creating a replacement invalidates the previous link.</p>
    </div>
    <form className="grid gap-3" onSubmit={e=>{e.preventDefault();void action("","POST",{kind:"email",email});}}>
      <h3 className="text-sm font-bold text-[#173472]">Invite by email</h3>
      <Field label="Email address"><input className={fieldClass} type="email" required maxLength={254} autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com"/></Field>
      <button className="btn-primary w-fit" disabled={busy}>Send email invitation</button>
      <p className={muted}>Existing account privacy preferences apply. The recipient must verify the invited address.</p>
    </form>
    {data.loading&&<p className={muted}>Loading invitations…</p>}
    {data.data?.invitations?.length>0&&<div className="space-y-2 border-t border-[#e3e7ef] pt-4">
      <h3 className="text-sm font-bold text-[#173472]">Recent invitations</h3>
      {data.data.invitations.map(i=>{
        const state=i.revokedAt?"Revoked":i.redeemedAt?"Accepted":Date.parse(i.expiresAt)<=now?"Expired":"Open";
        return <div key={i.invitationId} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e3e7ef] py-2 text-sm">
          <div><p className="font-semibold text-[#173472]">{i.kind==="email"?"Email invitation":"Share link"}</p><p className={muted}>{meetingDate(i.createdAt)} · {state}</p></div>
          {state==="Open"&&<button type="button" disabled={busy} className="text-sm font-semibold text-red-700" onClick={()=>{if(window.confirm("Revoke this invitation?"))void action("/"+i.invitationId,"DELETE",{});}}>Revoke</button>}
        </div>;
      })}
    </div>}
  </section>;
}

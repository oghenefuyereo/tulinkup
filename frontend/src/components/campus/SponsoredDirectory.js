"use client";

import {useEffect, useState} from "react";
import {partnershipRequest} from "@/lib/partnershipRequest";

export default function SponsoredDirectory({campus, school, search}) {
  const [booking,setBooking]=useState(false);
  const [notice,setNotice]=useState("");
  async function book(slot){
    if(booking||!window.confirm("Book 30 minutes on "+new Date(slot.time).toLocaleString()+"?"))return;
    setBooking(true);
    setNotice("");
    try{
      const result=await partnershipRequest("campus",{op:"peerBook",campus,slot:slot.id});
      window.location.assign("/meetings/"+encodeURIComponent(result.meeting));
    }catch{
      setNotice("Could not confirm the booking. Check Meetings before retrying.");
      setBooking(false);
      setRetry(value=>value+1);
    }
  }
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const page = result?.offset === offset && result?.retry === retry ? result : null;

  useEffect(() => {
    let active = true;
    partnershipRequest("campus", {op:"directory", campus, search, offset})
      .then(({items, more}) => {
        if (active) setResult({items, more, offset, retry});
      })
      .catch(() => {
        if (active) setResult({error:true, offset, retry});
      });
    return () => { active = false; };
  }, [campus, search, offset, retry]);

  return (
    <section className="space-y-4" aria-label="Institution-sponsored tutors">
      <h3 className="font-bold text-[#173472]">Institution-sponsored tutors</h3>
      {notice&&<p role="alert">{notice}</p>}
      {!page && <p role="status">Finding sponsored tutors…</p>}
      {page?.error && <div role="alert">
        <p>Could not load sponsored tutors.</p>
        <button className="btn-secondary" onClick={()=>setRetry(value=>value+1)}>Try again</button>
      </div>}
      {page?.items?.length===0 && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
        {search || offset ? "No matching sponsored tutors on this page." : "No sponsored tutors are listed at this campus yet."}
      </p>}
      {page?.items?.map(tutor=>(
        <article key={tutor.id} className="space-y-3 break-words rounded-xl border border-[#e3e7ef] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-[#173472]">{tutor.name}{tutor.mine?" (You)":""}</h4>
            <span className="rounded-full bg-[#fff5cd] px-3 py-1 text-xs font-bold text-[#674a04]">Institution-sponsored</span>
          </div>
          <p className="text-sm text-slate-600">{school}</p>
          <p className="text-sm font-semibold text-[#26469b]">{tutor.subject}</p>
          {tutor.url?<><a href={tutor.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-block text-sm font-bold text-[#26469b] underline">
            View school tutoring details ↗
          </a>
          <p className="text-xs text-slate-600">{new URL(tutor.url).hostname}</p></>:tutor.mine?<p>Manage times in Sponsored tutoring.</p>:
          tutor.slots?.length?<div className="flex flex-wrap gap-2">
            {tutor.slots.map(slot=><button type="button" className="btn-secondary" disabled={booking} key={slot.id} onClick={()=>book(slot)}>Book 30 min · {new Date(slot.time).toLocaleString()}</button>)}
          </div>:<p>No available times yet.</p>}
        </article>
      ))}
      {page?.items && (offset>0 || page.more) && <div className="flex items-center justify-between">
        <button className="btn-secondary" disabled={!offset} onClick={()=>setOffset(offset-20)}>Previous sponsored</button>
        <span>{offset/20+1}</span>
        <button className="btn-secondary" disabled={!page.more || offset>=20000} onClick={()=>setOffset(offset+20)}>Next sponsored</button>
      </div>}
    </section>
  );
}

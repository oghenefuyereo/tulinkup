"use client";
import {useEffect,useState} from "react";
export default function AdminTutorIdentityReview({tutorId}) {
 const [result,setResult]=useState(null);
 useEffect(()=>{
  const c=new AbortController();
  async function load(){try {const res=await fetch("/api/admin/tutor-identity-review/"+encodeURIComponent(tutorId),{cache:"no-store",signal:c.signal});const data=res.ok?await res.json():null;if(!c.signal.aborted)setResult({id:tutorId,status:res.status,review:data?.review});}catch{if(!c.signal.aborted)setResult({id:tutorId,status:503});}}
  void load();return ()=>c.abort();
 },[tutorId]);
 const current=result?.id===tutorId?result:null;
 const date=value=>value?new Date(value).toLocaleString():"Not recorded";
 return <div className="mt-3 space-y-3"><p className="font-semibold text-amber-700">Sandbox only — not eligible for live tutor approval.</p>{!current?<p role="status">Loading identity history...</p>:current.status!==200||!current.review?<p role="status">{[401,403].includes(current.status)?"Review access denied.":"Identity review unavailable."}</p>:current.review.history.length===0?<p>No sandbox Didit records found.</p>:current.review.history.map((row,i)=><div key={i} className="rounded-lg border p-3"><p className="font-semibold">{row.status.replaceAll("_"," ")}</p><p>Submitted: {date(row.submitted_at)}</p><p>Updated: {date(row.updated_at)}</p><p>Verified: {date(row.verified_at)}</p><p>Expires: {date(row.expires_at)}</p></div>)}</div>;
}

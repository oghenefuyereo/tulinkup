"use client";
import {useState,useEffect} from "react";
export default function AdminTutorReviewHistory({applicationId,revision,refresh}) {
  return <ReviewHistoryRequest
    key={JSON.stringify([applicationId, revision, refresh])}
    applicationId={applicationId}
    revision={revision}
  />;
}

function ReviewHistoryRequest({applicationId, revision}) {
 const [attempt,setAttempt]=useState(0);const [result,setResult]=useState(null);
 useEffect(()=>{const controller=new AbortController();(async()=>{try{const res=await fetch("/api/admin/tutor-applications/"+encodeURIComponent(applicationId)+"/review-history",{cache:"no-store",signal:controller.signal});const data=await res.json();if(!controller.signal.aborted)setResult(res.ok&&data.success===true&&data.history.revision===revision?data.history:false);}catch{if(!controller.signal.aborted)setResult(false);}})();return()=>controller.abort();},[applicationId,revision,attempt]);
 return <section className="mt-4 space-y-3"><h3 className="font-bold">Private notes and application history</h3><button type="button" className="rounded-lg border px-3 py-2" onClick={() => { setResult(null); setAttempt(v => v + 1); }}>Refresh history</button>{result===null?<p>Loading history...</p>:result===false?<p role="status">History unavailable. Check access or try again.</p>:<><h4 className="font-semibold">Saved notes</h4>{!result.notes.length&&<p>No notes yet.</p>}{result.notes.map((n,i)=><article key={i} className="rounded-lg border p-3"><p className="whitespace-pre-wrap break-words">{n.private_notes}</p><time className="text-xs">{new Date(n.created_at).toLocaleString()}</time></article>)}{result.moreNotes&&<p>Showing latest 50 notes.</p>}<h4 className="font-semibold">Application activity</h4>{!result.events.length&&<p>No activity yet.</p>}{result.events.map((e,i)=><p key={i}>{e.event_type.replaceAll("_"," ")} · {new Date(e.created_at).toLocaleString()}</p>)}{result.moreEvents&&<p>Showing latest 100 events.</p>}</>}</section>;
}

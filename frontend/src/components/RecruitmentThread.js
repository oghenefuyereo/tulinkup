"use client";
import {useEffect,useRef,useState} from "react";
import {LiveKitRoom,VideoConference} from "@livekit/components-react";
import "@livekit/components-styles";
import {sessionTime} from "@/lib/courseSessionTime.mjs";

const row="flex flex-wrap items-center gap-2";
const date=value=>new Date(value).toLocaleString();
function Button({children,...props}){return <button type="button" className="btn-secondary" {...props}>{children}</button>;}

export default function RecruitmentThread({mode,id,request,Report}){
 const student=mode==="student";
 const [data,set]=useState(null),[notice,say]=useState(""),[busy,wait]=useState(false),[connection,connect]=useState(null);
 const [before,page]=useState(""),[version,reload]=useState(0);
 const guard=useRef(false),retry=useRef(null);
 const call=data?.call;
 useEffect(()=>{
  let active=true,timeout;
  async function read(){
   try{
    const result=await request(mode,{op:"thread",id,before});
    if(!active)return;
    set(result);
    if(result.call?.state!=="live")connect(null);
   }catch(e){
    if(!active)return;
    if([401,403,404].includes(e.status)){set(null);connect(null);say("This conversation is unavailable. Refresh your dashboard.");return;}
    say("Could not refresh. Retrying shortly.");
   }
   if(active&&!before)timeout=setTimeout(read,15000);
  }
  read();
  return ()=>{active=false;clearTimeout(timeout);};
 },[id,mode,request,before,version]);
 useEffect(()=>{
  if(!connection)return;
  const t=setTimeout(()=>connect(null),Math.max(0,Date.parse(connection.until)-Date.now()));
  return ()=>clearTimeout(t);
 },[connection]);
 function refresh(){page("");reload(n=>n+1);}
 async function act(op,extra={},form){
  if(guard.current||!data)return;
  wait(true);guard.current=true;say("");
  try{
   const result=await request(mode,{op,id,...(op==="sendMessage"?{}:{revision:data.revision}),...extra});
   if(result.connection)connect(result.connection);
   if(op==="endCall")connect(null);
   if(op==="sendMessage")retry.current=null;
   form?.reset();refresh();
   say(result.closed===false?"Access has ended. The server will retry closing the room.":op==="sendMessage"?"Message sent.":result.connection?"":"Interview updated. Refresh the application list for the latest status.");
  }catch(e){
   if(e.status===409)refresh();
   say(({400:"Check the fields. Interviews must start in the next 90 days.",403:"Sign in again to continue.",404:"This application is no longer available.",409:"The interview changed or the time is unavailable. Check the current status and schedule.",429:"Please wait before sending more messages."})[e.status]||"Could not confirm this action. Refresh and try again.");
  }finally{guard.current=false;wait(false);}
 }
 const active=data&&!["hired","declined","withdrawn"].includes(data.stage);
 return <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
  <div className={row}><h3 className="font-bold text-[#173472]">Private recruitment conversation</h3><Button onClick={refresh}>Refresh</Button></div>
  <p role="status">{notice||(!data?"Loading…":"")}</p>
  {connection&&<div className="fixed inset-0 z-[9999] flex flex-col bg-black p-2 text-white">
   <div className="flex flex-wrap items-center justify-between gap-2 p-2"><strong>TuLinkUp interview</strong>
    <button type="button" onClick={()=>connect(null)}>Leave room</button>
    {!student&&<button type="button" className="rounded-lg bg-red-700 p-2" disabled={busy} onClick={()=>act("endCall")}>End for everyone</button>}
   </div>
   <div className="min-h-0 flex-1"><LiveKitRoom token={connection.token} serverUrl={connection.url} connect audio={false} video={false} data-lk-theme="default" style={{height:"100%"}} onDisconnected={()=>connect(null)} onError={()=>{connect(null);say("Video unavailable. Check your devices and rejoin.");}}>
    <VideoConference/>
   </LiveKitRoom></div>
  </div>}
  {data&&<fieldset disabled={busy} className="min-w-0 space-y-4">
   {call&&<div className="space-y-2 rounded-xl bg-white p-3">
    <h4 className="font-bold">Interview · {call.state}</h4>
    <p>{date(call.starts)} – {date(call.ends)} · local time</p>
    {active&&<div className={row}>
     {student&&call.state==="offered"&&<><Button onClick={()=>act("acceptCall")}>Confirm time</Button><Button onClick={()=>act("declineCall")}>Decline time</Button></>}
     {call.state==="confirmed"&&<p>{student?"The recruiter starts the call.":"Start up to 10 minutes early."}</p>}
     {call.ready&&(call.state==="live"||!student&&call.state==="confirmed")&&<button className="btn-primary" type="button" onClick={()=>act("joinCall")}>{call.state==="live"?"Join interview":"Start interview"}</button>}
     {!student&&call.state==="live"&&<Button onClick={()=>act("endCall")}>End interview</Button>}
     {(call.state==="confirmed"||!student&&call.state==="offered")&&<Button onClick={()=>window.confirm("Cancel this interview and notify the other person?")&&act("cancelCall")}>Cancel interview</Button>}
    </div>}
   </div>}
   {!student&&active&&call?.state!=="live"&&<details>
    <summary className="cursor-pointer font-semibold text-[#26469b]">{["offered","confirmed"].includes(call?.state)?"Reschedule interview":"Schedule video interview"}</summary>
    <form className="mt-3 space-y-3" onSubmit={e=>{
     e.preventDefault();const f=new FormData(e.currentTarget),starts=sessionTime(f.get("starts"));
     if(!starts||Date.parse(starts)>Date.now()+90*86400000){say("Choose a valid local time in the next 90 days.");return;}
     if(window.confirm("Send this time to the applicant? This replaces any previous interview time and requires confirmation."))act("offerCall",{starts,minutes:Number(f.get("minutes"))},e.currentTarget);
    }}>
     <label className="block">Start in your local time<input className="block w-full rounded-lg border p-2" type="datetime-local" name="starts" required/></label>
     <label className="block">Duration <select className="rounded-lg border p-2" name="minutes" defaultValue="30">{[15,30,45,60].map(n=><option value={n} key={n}>{n} minutes</option>)}</select></label>
     <button className="btn-primary">Send interview invitation</button>
    </form>
   </details>}
   <div className={row}>{data.messages.length===40&&<Button onClick={()=>page(data.messages[0].key)}>Older messages</Button>}{before&&<Button onClick={refresh}>Latest messages</Button>}</div>
   {!data.messages.length&&<p>No messages here yet.</p>}
   <div className="space-y-3">{data.messages.map(m=><article key={m.key} className={m.event?"rounded-lg border-l-4 border-yellow-400 bg-white p-3":m.mine?"ml-5 rounded-xl bg-blue-100 p-3":"mr-5 rounded-xl bg-white p-3"}>
    <p className="text-xs font-semibold">{m.event?"Interview update":m.mine?"You":student?"Hiring team":"Applicant"} · {date(m.sent_at)}</p>
    <p className="whitespace-pre-wrap break-words">{m.body}</p>
    {student&&!m.mine&&!m.event&&<Report id={id} message={m.key}/>}
   </article>)}</div>
   {active&&!before&&<form className="space-y-2" onSubmit={e=>{
    e.preventDefault();const body=new FormData(e.currentTarget).get("body").trim();
    if(!body)return;
    if(retry.current?.body!==body)retry.current={body,requestId:crypto.randomUUID()};
    act("sendMessage",retry.current,e.currentTarget);
   }}>
    <label className="block font-semibold">Message<textarea name="body" className="block w-full rounded-xl border p-3 font-normal" required rows={3} maxLength={1500} placeholder="Discuss the role or arrange a time"/></label>
    <button className="btn-primary">Send message</button>
   </form>}
  </fieldset>}
 </section>;
}

"use client";
import Link from "next/link";
import {useState,useCallback,useEffect} from "react";
import {LiveKitRoom,VideoConference} from "@livekit/components-react";
import "@livekit/components-styles";
import {sessionTime} from "@/lib/courseSessionTime.mjs";
import {partnershipRequest} from "@/lib/partnershipRequest";

const field="block rounded-xl border border-slate-300 bg-white p-3 max-w-full text-sm text-slate-900";
const when=value=>new Date(value).toLocaleString(undefined,{weekday:"short",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
function Booking({slots,application,previous,act}){
 if(!slots?.length)return <p className="text-sm text-slate-600">{previous?"No other times available.":"No times available yet. Please check again later."}</p>;
 return <form className="flex flex-wrap gap-2 items-end" onSubmit={e=>{
   e.preventDefault();
   const slot=new FormData(e.currentTarget).get("slot");
   if(slot&&(!previous||window.confirm("Move your demo to the selected time?")))act(previous?"move":"book",{slot,...(previous?{previous}:{}),...(application?{application}:{})});
 }}>
  <label className="min-w-0 text-sm font-semibold">{previous?"Change time":"Available times"}
   <select name="slot" required className={field} defaultValue="">
    <option value="" disabled>Choose a time</option>
    {slots.map(s=><option value={s.id} key={s.id}>{when(s.starts_at)}{s.host?" · "+s.host:""}</option>)}
   </select>
  </label>
  <button className="btn-primary">{previous?"Reschedule":"Book demo"}</button>
 </form>;
}
function problem(e,admin){
 if([401,403,404].includes(e.status))return admin?"Check your permissions and sign in again.":"This private link is unavailable. Open your latest email or request a new link.";
 if(e.status===429)return "Please wait before trying again.";
 if(e.status===409)return "That time or action is unavailable. Refresh and check for overlapping times. Hosts can start up to 10 minutes early.";
 if(e.status===400)return "Check your selection and choose a future time within 90 days.";
 return "We could not confirm the result. Refresh before trying again.";
}
// Only event handlers and effects advance this calendar's request sequence.
function createRequestGate(){
 let sequence=0, saving=false;
 return {
  beginRead(){return saving?null:++sequence;},
  isCurrent(id){return id===sequence;},
  invalidate(){sequence++;},
  beginWrite(){if(saving)return false;saving=true;sequence++;return true;},
  finishWrite(){saving=false;}
 };
}
export default function DemoCalendar({admin=false,access}){
 const [view,setView]=useState("list"),[offset,setOffset]=useState(0),[data,setData]=useState(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[room,setRoom]=useState(null);
 const [gate]=useState(createRequestGate);
 const send=useCallback(body=>partnershipRequest(admin?"demos":"demo",admin?body:{...body,access}),[admin,access]);
 const load=useCallback(async()=>{
   const request=gate.beginRead();
   if(request===null)return;
   try{
    const next=await send({op:view,offset});
    if(gate.isCurrent(request)){setData(next);setError("");}
   }catch(e){
    if(gate.isCurrent(request)){setError(problem(e,admin));setData(null);}
   }
 },[admin,view,offset,send,gate]);
 useEffect(()=>{
  if(room)return;
  const initial=setTimeout(load,0);
  const timer=setInterval(()=>{if(!document.hidden)void load();},admin?30000:15000);
  return ()=>{clearTimeout(initial);clearInterval(timer);gate.invalidate();};
 },[load,room,admin,gate]);
 function browse(tab,start=0){
  gate.invalidate();setData(null);setNotice("");setError("");setView(tab);setOffset(start);
 }
 async function act(op,fields){
  if(["cancel","end","withdraw"].includes(op)&&!window.confirm({cancel:"Cancel this demo and notify both parties?",end:"End the demo for everyone?",withdraw:"Remove this time from availability?"}[op]))return;
  if(!gate.beginWrite())return;
  let refresh=false;
  setBusy(true);setError("");setNotice("");
  try{
   const result=await send({op,...fields});
   if(result.connection){setRoom(result);return;}
   if(op==="end")setRoom(null);
   setNotice(({invite:"Private link queued for email.",add:"Time published.",withdraw:"Time removed.",end:"Demo ended.",book:"Demo booked. Confirmation emails queued.",move:"Demo moved. Updated details queued.",cancel:"Demo cancelled."})[op]);
   refresh=true;
  }catch(e){setError(problem(e,admin));}
  finally{gate.finishWrite();setBusy(false);}
  if(refresh)await load();
 }
 if(room)return <div className="fixed inset-0 z-[9999] flex flex-col bg-slate-950 text-white">
  <div className="flex flex-wrap items-center justify-between gap-3 p-3">
   <strong>TuLinkUp Team · Ends {when(room.ends)}</strong>
   <button disabled={busy} className="rounded-lg border px-4 py-2" onClick={()=>setRoom(null)}>Leave</button>
   {admin&&<button disabled={busy} className="rounded-lg bg-red-700 px-4 py-2" onClick={()=>act("end",{slot:room.id})}>End for everyone</button>}
   {error&&<p role="alert">{error}</p>}
  </div>
  <div className="min-h-0 flex-1">
   <LiveKitRoom token={room.connection.token} serverUrl={room.connection.url} connect audio={false} video={false} data-lk-theme="default" style={{height:"100%"}} onDisconnected={()=>setRoom(null)} onError={()=>{setRoom(null);setNotice("Video disconnected. Check your devices and rejoin.");}}>
    <VideoConference/>
   </LiveKitRoom>
  </div>
 </div>;
 return <section className="space-y-5 text-[#183366]">
  <header className="rounded-2xl bg-[#173472] p-6 text-white border-b-4 border-[#f3c729]">
   <p className="text-sm font-bold text-yellow-300">TuLinkUp Team · 30 minutes</p>
   <h1 className="text-3xl font-extrabold my-2">{admin?"Institution demos":"Your campus demo"}</h1>
   <p>{admin?"Only the assigned host can start the call.":"Use this private link to book, change or join your demo. Keep it private."} Times are shown in your local time zone.</p>
  </header>
  {error&&<p role="alert" className="text-red-800">{error} {!admin&&<Link href="/institutions/demo" className="underline" onClick={()=>{window.location.hash="";}}>Request another link</Link>}</p>}
  <p role="status">{busy?"Saving…":notice}</p>
  <fieldset disabled={busy} className="min-w-0 space-y-4">
   {data?.manager&&<details className="panel p-5"><summary className="cursor-pointer font-bold">Demo settings · Publish availability</summary>
    <p className="text-sm my-3">Add one 30-minute time within the next 90 days. Cancelled times must be published again.</p>
    <form className="flex flex-wrap gap-3 items-end" onSubmit={e=>{
     e.preventDefault();const values=new FormData(e.currentTarget),time=sessionTime(values.get("time"));
     if(!time){setError("Choose a valid future time.");return;}
     act("add",{host:values.get("host"),time});
    }}>
     <label>Assigned host<select className={field} name="host" required>{data.hosts.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
     <label>Local start<input className={field} name="time" type="datetime-local" required/></label>
     <button className="btn-primary">Publish time</button>
    </form>
   </details>}
   <div className="flex flex-wrap gap-2">
    {admin&&Object.entries({list:"Upcoming",...(data?.manager?{requests:"Requests"}:{}),history:"History"}).map(([id,label])=>
     <button key={id} disabled={view===id} aria-pressed={view===id} className={view===id?"btn-primary":"btn-secondary"} onClick={()=>browse(id)}>{label}</button>)}
    <button className="btn-secondary" onClick={load}>Refresh</button>
   </div>
   {!data&&!error&&<p>Loading schedule…</p>}
   {data&&!data.items.length&&<div className="panel p-6">{admin?"No entries on this page.":data.finished?"Your demo is complete. Thank you for joining us.":<Booking slots={data.available} act={act}/>}</div>}
   {data?.items.map(item=>{
    const {id:slot,state,mine}=item;
    const request=view==="requests";
    const application=admin?(request?slot:item.application_id):null;
    return <article key={slot} className="panel space-y-3 p-5 break-words">
     <h2 className="text-xl font-bold">{item.institution||(admin?"Available time":"TuLinkUp Team")}</h2>
     {item.representative&&<p>{item.representative} {item.email}</p>}
     {item.starts_at&&<p>{when(item.starts_at)} · <strong className="capitalize">{state}</strong>{item.host?" · "+item.host:""}</p>}
     {!admin&&state==="scheduled"&&<p>Join will appear here when your host starts the call.</p>}
     <div className="flex flex-wrap gap-2">
      {data.manager&&state==="open"&&<button className="btn-secondary" onClick={()=>act("withdraw",{slot})}>Withdraw time</button>}
      {mine&&state==="scheduled"&&<button className="btn-primary" onClick={()=>act("start",{slot})}>Start demo</button>}
      {state==="live"&&(mine||!admin)&&<button className="btn-primary" onClick={()=>act("join",{slot})}>Join demo</button>}
      {mine&&state==="live"&&<button className="btn-secondary" onClick={()=>act("end",{slot})}>End for everyone</button>}
      {data.manager&&(request||state==="scheduled")&&<button className="btn-secondary" onClick={()=>act("invite",{application})}>Email private link</button>}
      {(data.manager||!admin)&&state==="scheduled"&&<button className="btn-secondary text-red-800" onClick={()=>act("cancel",{slot})}>Cancel demo</button>}
     </div>
     {(data.manager||!admin)&&(request||state==="scheduled")&&<Booking slots={data.available} previous={request?null:slot} application={application} act={act}/>}
    </article>;
   })}
   <div className="flex gap-3">
    {offset>0&&<button className="btn-secondary" onClick={()=>browse(view,offset-20)}>Previous</button>}
    {data?.hasMore&&<button className="btn-secondary" onClick={()=>browse(view,offset+20)}>Next</button>}
   </div>
  </fieldset>
 </section>;
}

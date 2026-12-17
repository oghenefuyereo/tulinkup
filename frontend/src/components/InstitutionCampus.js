"use client";
import {useState,useEffect} from "react";
import {partnershipRequest} from "@/lib/partnershipRequest";

export function CampusConnection({application}){
 const [state,setState]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function submit(op,campus=null){
  if(op!=="options"&&!window.confirm(op==="link"?"Allow this institution to view the selected campus roster, tutor applications and activity and publish school posts?":"Disconnect this campus, remove its school posts and school reviews, and end staff sessions?"))return;
  setBusy(true);setError("");
  try{setState(await partnershipRequest("link",{application,op,campus}));}
  catch{setError("Unable to update the connection. Check your session and reload the campus options.");}
  finally{setBusy(false);}
 }
 return <fieldset className="space-y-3 rounded-xl bg-blue-50 p-4" disabled={busy}>
  <h4 className="font-bold">Campus directory access</h4>
  <p>Confirm the school’s authority to access campus records before linking. Only matching enabled domains are available.</p>
  <button className="btn-secondary" onClick={()=>submit("options")}>{busy?"Checking…":"Check campus connection"}</button>
  {error&&<p role="alert">{error}</p>}
  {state&&!state.options.length&&<p>No matching campus in the directory.</p>}
  {state?.options.filter(item=>!state.campus||item.id===state.campus).map(item=><div key={item.id} className="flex flex-wrap items-center gap-3">
   <strong>{item.name}</strong><button className="btn-secondary" onClick={()=>submit(state.campus?"unlink":"link",item.id)}>{state.campus?"Disconnect campus":"Connect campus"}</button></div>)}
 </fieldset>;
}
export function CampusBulletins(){
 const [items,setItems]=useState([]);
 useEffect(()=>{
  let active=true;
  partnershipRequest("board",{}).then(r=>{if(active)setItems(r.items);}).catch(()=>{});
  return ()=>{active=false;};
 },[]);
 if(!items.length)return null;
 return <section className="panel space-y-4 p-5">
  <h2 className="text-xl font-extrabold text-[#173472]">School announcements and events</h2>
  {items.map(item=><article className="space-y-2 break-words border-t border-slate-200 pt-3" key={item.id}>
   <p className="text-sm font-semibold text-[#26469b]">{item.display_name} · {item.starts_at?"Event starts ":"Posted "}{new Date(item.starts_at||item.posted_at).toLocaleString()}</p>
   <h3 className="font-bold">{item.title}</h3><p className="whitespace-pre-wrap">{item.body}</p>
  </article>)}
 </section>;
}

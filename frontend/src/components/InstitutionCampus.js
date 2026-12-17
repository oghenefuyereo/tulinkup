"use client";
import {useState,useEffect} from "react";
import {partnershipRequest} from "@/lib/partnershipRequest";

export function CampusConnection({application}){
 const [state,setState]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function submit(op,campus=null){
  if(["enable","disable"].includes(op)&&!window.confirm(op==="enable"?"Confirm the institution has authorized a funded peer tutoring program. The school will still need to open applications.":"End this intake and archive access to its applications? To pause temporarily, use the school dashboard."))return;
  if(["link","unlink"].includes(op)&&!window.confirm(op==="link"?"Allow this institution to view the selected campus roster, tutor applications and activity and publish school posts?":"Disconnect this campus, remove its school posts, reviews, resources, questions and sponsored intake access, and end staff sessions?"))return;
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
  {state&&!state.options.length&&<form className="space-y-3" onSubmit={async e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    const domain=form.get("domain").trim().toLowerCase(),country=form.get("country").trim().toUpperCase();
    if(!window.confirm("Publish "+domain+" ("+country+") in the shared campus directory? This does not connect the school."))return;
    setBusy(true);setError("");
    try{await partnershipRequest("directory",{application,domain,country});await submit("options");}
    catch{setError("Check the verified domain, country code and existing directory entries before retrying.");}
    finally{setBusy(false);}
   }}>
   <p>No matching campus. Check for an existing listing first. Use the verified school domain or its student subdomain. After publication, review the match and select Connect campus separately.</p>
   <label className="block">Student email domain<input name="domain" required maxLength={252} placeholder="students.school.edu" className="block w-full rounded-lg border p-2"/></label>
   <label className="block">Two-letter country code<input name="country" required pattern="[A-Za-z]{2}" maxLength={2} placeholder="CA" className="block rounded-lg border p-2"/></label>
   <button className="btn-secondary" type="submit">Publish directory entry</button>
  </form>}
  {state?.options.filter(item=>!state.campus||item.id===state.campus).map(item=><div key={item.id} className="flex flex-wrap items-center gap-3">
   <strong>{item.name}</strong><button className="btn-secondary" onClick={()=>submit(state.campus?"unlink":"link",item.id)}>{state.campus?"Disconnect campus":"Connect campus"}</button>
   {state.campus&&<button className="btn-secondary" type="button" onClick={()=>submit(state.sponsored?"disable":"enable",item.id)}>{state.sponsored?"End sponsored intake":"Enable sponsored tutoring"}</button>}
   </div>)}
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

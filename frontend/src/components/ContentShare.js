"use client";
import {useRef,useState} from "react";
import {useAuth} from "@/context/AuthContext";
import {sharingLinks,sharingRequest} from "@/lib/contentSharing.mjs";
import {listConversations,sendMessage} from "@/lib/messagingApi";

const channels=[["whatsapp","WhatsApp"],["facebook","Facebook"],["linkedin","LinkedIn"],["x","X"],["telegram","Telegram"],["email","Email"]];
export default function ContentShare(props){
 const {user}=useAuth();
 return <ShareMenu key={String(user?.userId??user?.id??"guest")+":"+props.kind+":"+props.id} {...props}/>;
}
function ShareMenu({kind,id,label="Share"}){
 const [state,setState]=useState(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [thoughts,setThoughts]=useState(""),[compose,setCompose]=useState(false),[conversations,setConversations]=useState(null),[recipient,setRecipient]=useState("");
 const lock=useRef(false);
 const key={kind,id:String(id)};
 const target=state?.target,links=target?.canShare?sharingLinks(window.location.origin,target.path,target.title):null;
 async function load(){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");setState(null);
  try{setState(await sharingRequest({action:"target",...key}));}
  catch(e){setNotice(e.message);}finally{setBusy(false);lock.current=false;}
 }
 const intent=channel=>void sharingRequest({action:"intent",...key,channel}).catch(()=>{});
 async function mutation(action,text=thoughts){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{
   await sharingRequest({action,...key,...(action==="repost"?{thoughts:text}:{})});
   setState(await sharingRequest({action:"target",...key}));
   setCompose(false);setThoughts("");setNotice(action==="undo"?"Repost removed.":"Reposted to the Learning Feed.");
   window.dispatchEvent(new Event("tulinkup:reposts"));
  }catch(e){setNotice(e.message);}finally{setBusy(false);lock.current=false;}
 }
 async function message(){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{
   if(!conversations){const data=await listConversations({limit:30});setConversations((data.conversations||[]).filter(c=>!c.is_blocked&&c.accounts_available!==false));return;}
   const current=await sharingRequest({action:"target",...key});
   if(!current.target.canShare)throw Error("This content is no longer shareable.");
   const currentLink=sharingLinks(window.location.origin,current.target.path,current.target.title);
   await sendMessage(recipient,{body:currentLink.href,clientMessageId:crypto.randomUUID()});
   intent("message");setConversations(null);setRecipient("");setNotice("Link sent.");
  }catch(e){setNotice(e.message);}finally{setBusy(false);lock.current=false;}
 }
 return <details className="min-w-0 rounded-lg border border-[#dce3ee] bg-white p-2 text-sm" onToggle={e=>{if(e.currentTarget.open)void load();}}>
  <summary className="cursor-pointer font-bold text-[#26469b]">{label}</summary>
  <div className="mt-2 space-y-3">
   {busy&&!target&&<p role="status">Checking sharing permissions…</p>}
   {target&&!target.canShare&&!target.canRepost&&!state.own&&<p>Sharing is not available for this content.</p>}
   {links&&<>
    <input aria-label="Share link" className="w-full min-w-0 rounded-lg border p-2" value={links.href} readOnly onFocus={e=>e.target.select()}/>
    <div className="flex flex-wrap items-center gap-3 text-[#26469b]">
     <button type="button" className="btn-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(links.href);intent("copy");setNotice("Link copied.");}catch{setNotice("Select and copy the link above.");}}}>Copy link</button>
     {typeof navigator.share==="function"&&<button type="button" className="btn-secondary" onClick={async()=>{try{await navigator.share({title:target.title,url:links.href});intent("native");}catch(e){if(e.name!=="AbortError")setNotice("Use Copy link instead.");}}}>More apps</button>}
     {channels.map(([channel,name])=><a key={channel} href={links[channel]} target={channel==="email"?undefined:"_blank"} rel="noopener noreferrer" onClick={()=>intent(channel)}>{name}</a>)}
    </div>
    <button type="button" className="btn-secondary" disabled={busy} onClick={()=>{if(conversations){setConversations(null);setRecipient("");}else void message();}}>{conversations?"Cancel message":"Send in messages"}</button>
    {conversations&&<div className="space-y-2"><label className="block">Choose an existing conversation<select value={recipient} onChange={e=>setRecipient(e.target.value)} className="block w-full rounded-lg border p-2"><option value="">Select recipient</option>{conversations.map(c=><option key={c.id} value={c.id}>{c.participant_name}</option>)}</select></label>
    {!conversations.length&&<p>No available conversations.</p>}<button type="button" className="btn-primary" disabled={!recipient||busy} onClick={message}>Send link</button></div>}
   </>}
   {target&&(target.canRepost||state.own)&&<div className="space-y-2 border-t pt-2">
    <p className="text-xs text-[#68758c]">{state.count} visible {state.count===1?"repost":"reposts"}</p>
    {state.own?<button type="button" className="btn-secondary" disabled={busy} onClick={()=>mutation("undo")}>Undo repost</button>:<>
      <button type="button" className="btn-secondary" disabled={busy} onClick={()=>{setThoughts("");void mutation("repost","");}}>Repost to Community</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={()=>setCompose(v=>!v)}>{compose?"Cancel":"Repost with thoughts"}</button>
      {compose&&<div className="space-y-2"><textarea aria-label="Your thoughts" maxLength={1000} rows={3} value={thoughts} onChange={e=>setThoughts(e.target.value)} className="w-full rounded-lg border p-2"/><button type="button" className="btn-primary" disabled={busy||!thoughts.trim()} onClick={()=>mutation("repost")}>Publish repost</button></div>}
    </>}
   </div>}
   {notice&&<p role="status" className="break-words">{notice}</p>}
  </div>
 </details>;
}

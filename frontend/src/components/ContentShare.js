"use client";
import {useEffect,useRef,useState} from "react";
import {useAuth} from "@/context/AuthContext";
import {sharingLinks,sharingRequest} from "@/lib/contentSharing.mjs";
import {listConversations,sendMessage} from "@/lib/messagingApi";
import {sharingControls,statusFromTarget,statusSignature} from "@/lib/postSharingPresentation.mjs";
import {FeedIcon} from "./feed/CommunityPostUI";

const channels=[["whatsapp","WhatsApp"],["facebook","Facebook"],["linkedin","LinkedIn"],["x","X"],["telegram","Telegram"],["email","Email"]];
const action="flex min-h-11 w-full min-w-0 flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] sm:text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
const option="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold hover:bg-slate-100 disabled:opacity-50";
export default function ContentShare(props){
 const {user}=useAuth();
 return <ShareMenu key={String(user?.userId??user?.id??"guest")+":"+props.kind+":"+props.id} signedIn={Boolean(user)} viewerId={String(user?.userId??user?.id??"")} {...props}/>;
}
function ShareMenu({kind,id,label="Share",compact=false,status,signedIn,viewerId,authorId,isOwner=false}){
 const [state,setState]=useState(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [mode,setMode]=useState("share"),[thoughts,setThoughts]=useState(""),[compose,setCompose]=useState(false),[conversations,setConversations]=useState(null),[recipient,setRecipient]=useState("");
 const [toast,setToast]=useState("");const timer=useRef(null),dialog=useRef(null),lock=useRef(false),trigger=useRef(null);
 const [local,setLocal]=useState(null);
 const signature=statusSignature(status);
 const currentStatus=local?.base===signature?local.status:status;
 const {own,canRepost,canShare}=sharingControls({kind,authorId,viewerId,isOwner,signedIn,status:currentStatus});
 const key={kind,id:String(id)}, target=state?.target;
 const links=target?.canShare?sharingLinks(window.location.origin,target.path,target.title):null;
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 useEffect(()=>{
  const sync=e=>{if(e.detail?.kind===kind&&e.detail?.id===String(id)&&e.detail.state){setState(e.detail.state);setLocal({base:signature,status:statusFromTarget(e.detail.state)});}};
  window.addEventListener("tulinkup:reposts",sync);return()=>window.removeEventListener("tulinkup:reposts",sync);
 },[kind,id,signature]);
 function flash(message){clearTimeout(timer.current);setToast(message);timer.current=setTimeout(()=>setToast(""),3200);}
 function close(){dialog.current?.close();trigger.current?.focus();}
 async function open(next,e){
  if(lock.current)return;trigger.current=e.currentTarget;setMode(next);setCompose(false);setThoughts("");setConversations(null);setRecipient("");setNotice("");setState(null);
  dialog.current?.showModal();lock.current=true;setBusy(true);
  try{const data=await sharingRequest({action:"target",...key});setState(data);setLocal({base:signature,status:statusFromTarget(data)});}
  catch(e){setNotice(e.message);}finally{setBusy(false);lock.current=false;}
 }
 const intent=channel=>void sharingRequest({action:"intent",...key,channel}).catch(()=>{});
 async function mutation(action,text=thoughts){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");
  try{
   const result=await sharingRequest({action,...key,...(action==="repost"?{thoughts:text}:{})});
   const fallback={...state,own:action==="undo"?null:result.own,count:Math.max(0,(Number(state?.count)||0)+(action==="undo"?-1:state?.own?0:1))};
   const updated=await sharingRequest({action:"target",...key}).catch(()=>fallback);
   window.dispatchEvent(new CustomEvent("tulinkup:reposts",{detail:{...key,state:updated}}));
   close();flash(action==="undo"?"Repost removed.":"Reposted to the Learning Feed.");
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
   intent("message");close();flash("Link sent.");
  }catch(e){setNotice(e.message);}finally{setBusy(false);lock.current=false;}
 }
 const shareButton=<button type="button" className={compact?action+" text-[#68758c]":"btn-secondary"} onClick={e=>open("share",e)} aria-label={label}><FeedIcon name="share"/><span>{compact?"Share":label}</span></button>;
 const repostButton=canRepost?<button type="button" className={compact?action+" "+(own?"text-emerald-700":"text-[#68758c]"):"btn-secondary "+(own?"text-emerald-700":"")} aria-pressed={Boolean(own)} onClick={e=>open("repost",e)}><FeedIcon name="repeat"/><span>{own?"Reposted":"Repost"}</span></button>:null;
 if(currentStatus===null&&compact)return null;
 return <>
  {compact?<>{repostButton}{canShare&&shareButton}</>:<div className="flex flex-wrap gap-2">{shareButton}{repostButton}</div>}
  <dialog ref={dialog} onClick={e=>{if(e.target===dialog.current)close();}} onCancel={e=>{e.preventDefault();close();}} aria-label={mode==="share"?label:"Repost options"}
   className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-white p-5 text-[#17233d] shadow-xl backdrop:bg-slate-900/50 sm:inset-0 sm:m-auto sm:h-fit sm:max-w-md sm:rounded-2xl">
   <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
    <h2 className="text-lg font-bold">{mode==="share"?label:"Repost"}</h2><button type="button" className="rounded-lg p-2 hover:bg-slate-100" onClick={close} aria-label="Close"><FeedIcon name="close"/></button>
   </div>
   <div className="space-y-3 pt-3">
    {busy&&!target&&<p role="status" className="text-sm">Checking sharing permissions…</p>}
    {mode==="share"&&target&&!target.canShare&&<p className="text-sm">Sharing is not available for this content.</p>}
    {mode==="share"&&links&&<>
      <button type="button" className={option} onClick={async()=>{try{await navigator.clipboard.writeText(links.href);intent("copy");close();flash("Link copied.");}catch{setNotice("Select and copy the link below.");}}}><FeedIcon name="link"/> Copy link</button>
      <input aria-label="Share link" className="w-full rounded-lg border border-slate-200 p-2 text-xs" value={links.href} readOnly onFocus={e=>e.target.select()}/>
      {signedIn&&<button type="button" className={option} disabled={busy} onClick={()=>{if(conversations){setConversations(null);setRecipient("");}else void message();}}><FeedIcon name="send"/>{conversations?"Cancel message":"Send in TuLinkUp Messages"}</button>}
      {conversations&&<div className="space-y-2"><label className="block text-sm">Choose an existing conversation<select value={recipient} onChange={e=>setRecipient(e.target.value)} className="block w-full rounded-lg border p-2"><option value="">Select recipient</option>{conversations.map(c=><option key={c.id} value={c.id}>{c.participant_name}</option>)}</select></label>{!conversations.length&&<p className="text-sm">No available conversations.</p>}<button type="button" className="btn-primary" disabled={!recipient||busy} onClick={message}>Send link</button></div>}
      <p className="border-t border-slate-200 pt-3 text-sm font-semibold">Share externally</p>
      <div className="grid grid-cols-3 gap-2">
      {channels.map(([channel,name])=><a key={channel} href={links[channel]} target={channel==="email"?undefined:"_blank"} rel="noopener noreferrer" onClick={()=>intent(channel)} className="flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl bg-slate-50 p-2 text-center text-xs font-semibold hover:bg-blue-50"><span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-[#26469b] text-sm font-bold text-white">{channel==="email"?"@":name.slice(0,2)}</span>{name}</a>)}
      {typeof navigator.share==="function"&&<button type="button" className="flex flex-col items-center justify-center gap-1 rounded-xl bg-slate-50 p-2 text-xs font-semibold hover:bg-blue-50" onClick={async()=>{try{await navigator.share({title:target.title,url:links.href});intent("native");close();}catch(e){if(e.name!=="AbortError")setNotice("Use Copy link instead.");}}}><FeedIcon name="share"/>More apps</button>}
      </div>
    </>}
    {mode==="repost"&&target&&!(target.canRepost||state.own)&&<p className="text-sm">Reposting is not available for this content.</p>}
    {mode==="repost"&&target&&(target.canRepost||state.own)&&<>
      {state.own?<button type="button" className={option+" text-emerald-700"} disabled={busy} onClick={()=>mutation("undo")}><FeedIcon name="repeat"/>Undo repost</button>:<>
       <button type="button" className={option} disabled={busy} onClick={()=>mutation("repost","")}><FeedIcon name="repeat"/><span>Repost<span className="block text-xs font-normal text-slate-500">Share with your community.</span></span></button>
       <button type="button" className={option} disabled={busy} onClick={()=>setCompose(v=>!v)}><FeedIcon name="edit"/><span>Repost with thoughts<span className="block text-xs font-normal text-slate-500">Add your own commentary.</span></span></button>
       {compose&&<div className="space-y-2"><textarea aria-label="Your thoughts" maxLength={1000} rows={3} value={thoughts} onChange={e=>setThoughts(e.target.value)} className="w-full rounded-lg border p-2"/><button type="button" className="btn-primary" disabled={busy||!thoughts.trim()} onClick={()=>mutation("repost")}>Publish repost</button></div>}
      </>}
    </>}
    {notice&&<p role="status" className="break-words text-sm text-slate-600">{notice}</p>}
   </div>
  </dialog>
  {toast&&<span role="status" className="fixed bottom-20 left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2 rounded-xl bg-[#17233d] px-4 py-3 text-sm text-white shadow-lg sm:bottom-6">{toast}</span>}
 </>;
}

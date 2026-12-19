"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {useAuth} from "@/context/AuthContext";

export function announcementUrl(value,image=false){
 if(typeof value!=="string"||value.length>1000||/[\s\\\x00-\x1f\x7f]/.test(value)||/%(?:2f|5c|0[0-9a-f])/i.test(value))return null;
 if(value.startsWith("/")&&!value.startsWith("//"))return !image||/^\/images\/[\w./-]+\.(png|jpe?g|webp|gif|avif)$/i.test(value)?value:null;
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&u.hostname.includes(".")?u.href:null;}catch{return null;}
}
export function AnnouncementCard({item,compact=false}){
 const image=announcementUrl(item.image_url,true),href=announcementUrl(item.action_url);
 return <article className="space-y-2 rounded-xl border border-[#dbe2ed] bg-white p-4">
  {item.pinned&&<p className="text-xs font-bold text-[#26469b]">Pinned announcement</p>}
  {image&&
   // eslint-disable-next-line @next/next/no-img-element -- administrator-selected HTTPS image; no server-side proxy or optimization.
   <img src={image} referrerPolicy="no-referrer" alt="" loading="lazy" className="max-h-48 w-full rounded-lg object-cover" />}
  <h3 className="break-words font-extrabold text-[#173472]">{item.title}</h3>
  <p className={"whitespace-pre-wrap break-words leading-6 text-[#52617b] "+(compact?"text-xs line-clamp-4":"text-sm")}>{item.body}</p>
  {href&&<a href={href} rel={href.startsWith("https:")?"noopener noreferrer":undefined} className="inline-block text-sm font-bold text-[#26469b] hover:underline">{item.action_label||"Learn more"}</a>}
 </article>;
}
function Feed({compact=false,school=false,accountKey}){
 const [offset,setOffset]=useState(0),[version,setVersion]=useState(0),[result,setResult]=useState(null);
 const key=JSON.stringify([offset,version,accountKey,school]);
 useEffect(()=>{
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(25000)]);
  async function load(){
   try{
    const response=school?await fetch("/api/institutions/portal",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({op:"platformAnnouncements",offset}),cache:"no-store",credentials:"same-origin",signal}):
      await fetch("/api/platform-announcements?offset="+offset,{cache:"no-store",credentials:"same-origin",signal});
    const data=await response.json();
    if(!response.ok||data?.success!==true||!Array.isArray(data.items))throw Error("Unavailable");
    if(!controller.signal.aborted)setResult({key,items:data.items,more:data.more===true});
   }catch{if(!controller.signal.aborted)setResult({key,error:true});}
  }
  load();
  return ()=>controller.abort();
 },[key,offset,school]);
 const data=result?.key===key?result:null;
 // Refresh active sidebar announcements without requiring navigation or deployment.
 useEffect(()=>{
  const timer=setInterval(()=>{if(document.visibilityState==="visible")setVersion(v=>v+1);},60000);
  return ()=>clearInterval(timer);
 },[]);
 if(!data)return <p role="status" className="text-sm text-[#68758c]">Loading announcements…</p>;
 if(data.error)return <div className="space-y-2"><p role="alert" className="text-xs text-[#68758c]">Announcements temporarily unavailable.</p><button className="text-sm font-bold text-[#26469b]" onClick={()=>setVersion(v=>v+1)}>Retry</button></div>;
 return <div className="space-y-3">
  {!data.items.length&&<p className="text-sm text-[#68758c]">No current announcements.</p>}
  {(compact?data.items.slice(0,3):data.items).map(item=><AnnouncementCard key={item.id} item={item} compact={compact}/>)}
  {compact?<Link href="/announcements" className="text-sm font-bold text-[#26469b] hover:underline">View all announcements</Link>:
    <div className="flex flex-wrap gap-3">{offset>0&&<button onClick={()=>setOffset(v=>Math.max(0,v-20))} className="btn-secondary">Previous</button>}{data.more&&<button onClick={()=>setOffset(v=>v+20)} className="btn-secondary">Next</button>}</div>}
 </div>;
}
export default function PlatformAnnouncementFeed({compact=false}){
 const {user,loading}=useAuth();
 if(loading)return <p className="text-sm text-[#68758c]" role="status">Loading announcements…</p>;
 const accountKey=String(user?.id??user?.userId??"public")+":"+String(user?.role??"public");
 return <Feed key={accountKey} accountKey={accountKey} compact={compact}/>;
}
export function InstitutionPlatformAnnouncements({accountKey}){return <Feed key={accountKey} accountKey={accountKey} school/>;}

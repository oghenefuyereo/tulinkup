"use client";
import {useCallback,useEffect,useState,useRef} from "react";
import {sharingRequest} from "@/lib/contentSharing.mjs";
import {statusFromTarget} from "@/lib/postSharingPresentation.mjs";
export function targetKey(kind,id){return kind+":"+String(id);}
export function useSharingStatuses(targets,enabled=true,viewer=""){
 const key=JSON.stringify([...new Map(targets.map(t=>[targetKey(t.kind,t.id),{kind:t.kind,id:String(t.id)}])).values()]);
 const [state,setState]=useState({key:"",viewer:"",values:{}}),[version,setVersion]=useState(0);
 useEffect(()=>{
  const sync=e=>{
   const detail=e.detail, updated=statusFromTarget(detail?.state);
   if(updated&&detail?.kind&&detail?.id){
    const k=targetKey(detail.kind,detail.id);
    setState(prev=>prev.viewer===viewer&&prev.key===key&&Object.hasOwn(prev.values,k)?{...prev,values:{...prev.values,[k]:updated}}:prev);
   }
   setVersion(v=>v+1);
  };
  const refresh=()=>setVersion(v=>v+1);
  window.addEventListener("tulinkup:reposts",sync);window.addEventListener("focus",refresh);
  return()=>{window.removeEventListener("tulinkup:reposts",sync);window.removeEventListener("focus",refresh);};
 },[key,viewer]);
 useEffect(()=>{
  if(!enabled)return;
  const targets=JSON.parse(key);if(!targets.length)return;
  const c=new AbortController();
  async function load(){
   const all={};
   for(let n=0;n<targets.length;n+=20){
    const chunk=targets.slice(n,n+20);
    const data=await sharingRequest({action:"status",targets:chunk},c.signal);
    for(const t of chunk)all[targetKey(t.kind,t.id)]=null;
    for(const t of data.statuses||[])all[targetKey(t.kind,t.id)]=t;
   }
   if(!c.signal.aborted)setState({key,viewer,values:all});
  }
  void load().catch(()=>{});
  return()=>c.abort();
 },[key,enabled,version,viewer]);
 return enabled&&state.key===key&&state.viewer===viewer?state.values:{};
}
export function useReposts(enabled,viewer=""){
 const [state,setState]=useState({items:[],more:false,offset:0,loading:enabled,error:"",ready:false,viewer:""});
 const active=useRef(null);
 const load=useCallback(async(offset=0)=>{
  if(!enabled)return;
  active.current?.abort();
  const c=new AbortController();active.current=c;
  setState(p=>({...p,viewer,loading:true,error:"",...(p.viewer!==viewer?{items:[],ready:false,more:false,offset:0}: {})}));
  try{
   const data=await sharingRequest({action:"feed",offset},c.signal);
   if(!c.signal.aborted)setState(p=>({items:[...new Map([...(offset?p.items:[]),...data.items].map(i=>[i.id,i])).values()],viewer,more:data.more,offset:offset+20,loading:false,error:"",ready:true}));
  }catch(e){if(!c.signal.aborted)setState(p=>({...p,items:offset?p.items:[],more:offset?p.more:false,loading:false,error:e.message,ready:true}));}
  finally{if(active.current===c)active.current=null;}
 },[enabled,viewer]);
 useEffect(()=>{
  if(!enabled)return;
  const refresh=()=>void load(0);
  const timer=setTimeout(refresh,0);
  window.addEventListener("tulinkup:reposts",refresh);window.addEventListener("focus",refresh);
  return()=>{clearTimeout(timer);active.current?.abort();window.removeEventListener("tulinkup:reposts",refresh);window.removeEventListener("focus",refresh);};
 },[enabled,load]);
 return {...state,...(!enabled||state.viewer!==viewer?{items:[],more:false,error:"",loading:enabled,ready:!enabled}:{}),refresh:()=>load(0),next:()=>load(state.offset)};
}

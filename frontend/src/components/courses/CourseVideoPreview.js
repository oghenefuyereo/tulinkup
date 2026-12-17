"use client";
import {useEffect,useRef,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";
export default function CourseVideoPreview({path}){
  const media=useRef(null),resume=useRef(0),playing=useRef(false);
  const [access,setAccess]=useState(null);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();let timer;
    async function load(){
      try{
        const data=await courseRequest(path,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])});
        if(controller.signal.aborted)return;
        const url=new URL(data.playbackUrl);
        if(data.kind!=="video"||url.origin!=="https://stream.mux.com")throw new Error("Video access unavailable.");
        setAccess(data);setError("");
        timer=setTimeout(load,240000);
      }catch(err){if(!controller.signal.aborted){setAccess(null);setError(err.message);}}
    }
    load();return()=>{controller.abort();clearTimeout(timer);};
  },[path,retry]);
  useEffect(()=>{
    const el=media.current;if(!el||!access)return;
    let disposed=false,hls;
    function restore(){
      if(resume.current>0&&Number.isFinite(el.duration)&&resume.current<el.duration)el.currentTime=resume.current;
      if(playing.current)el.play().catch(()=>{});
    }
    function fail(){if(!disposed)setError("Video playback interrupted. Select Retry preview.");}
    el.addEventListener("loadedmetadata",restore);el.addEventListener("error",fail);
    async function attach(){
      try {
        const {default:Hls}=await import("hls.js");
        if(disposed)return;
        if(Hls.isSupported()){
          hls=new Hls({enableWorker:true,capLevelToPlayerSize:true});
          hls.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal)fail();});
          hls.loadSource(access.playbackUrl);hls.attachMedia(el);
        }else if(el.canPlayType("application/vnd.apple.mpegurl"))el.src=access.playbackUrl;
        else fail();
      }catch{fail();}
    }
    attach();
    return()=>{disposed=true;resume.current=el.currentTime||0;playing.current=!el.paused&&!el.ended;
      el.pause();el.removeEventListener("loadedmetadata",restore);el.removeEventListener("error",fail);
      hls?.destroy();el.removeAttribute("src");el.load();};
  },[access]);
  return <div className="space-y-2">
    {!access&&!error&&<p role="status" className="text-sm text-[#68758c]">Loading video preview…</p>}
    {error&&<div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error} <button onClick={()=>{setError("");setRetry(v=>v+1);}} className="font-bold underline">Retry preview</button></div>}
    <video ref={media} controls playsInline preload="metadata" className="aspect-video w-full rounded-xl bg-black"/>
  </div>;
}

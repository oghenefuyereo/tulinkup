"use client";
import {useEffect,useRef,useState,useCallback} from "react";
import {courseRequest} from "@/lib/coursesClient";
import {mergeRanges,resumePosition,SPEEDS} from "@/lib/courseVideoLearning.mjs";
// Browser text tracks are imperative media objects, not React state.
function selectTextTrack(element,value){
  if(!element)return;
  for(const t of element.textTracks)t.mode="disabled";
  if(value!=="off"){
    const node=[...element.querySelectorAll("track")][Number(value)];
    if(node?.track)node.track.mode="showing";
  }
}
export default function CourseVideoPreview({path,learningPath,learner=false,draft=false,onCompletion,accessLoader}){
  const media=useRef(null),resume=useRef(0),playing=useRef(false),coverage=useRef([]),speedRef=useRef(1);
  const alive=useRef(false),tracking=useRef(false),last=useRef(""),queue=useRef(Promise.resolve()),lastTime=useRef(0),completion=useRef(onCompletion);
  const [access,setAccess]=useState(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const [speed,setSpeed]=useState(1),[tracks,setTracks]=useState([]),[selected,setSelected]=useState("off");
  const [watched,setWatched]=useState(0),[trackingError,setTrackingError]=useState(""),[resumeLabel,setResumeLabel]=useState(0);
  const [done,setDone]=useState(false);
  useEffect(()=>{completion.current=onCompletion;},[onCompletion]);
  const save=useCallback((finish=false,element=media.current)=>{
    if(!learner||!tracking.current||!element||!Number.isFinite(element.duration)||!Number.isFinite(element.currentTime))return;
    coverage.current=mergeRanges(coverage.current,element.played,element.duration,element.ended);
    const position=Math.min(7200,element.currentTime);
    const payload={action:"save",position:Math.round(position*1000)/1000,ranges:coverage.current.slice(-120),finish};
    if(!finish&&last.current===JSON.stringify(payload))return;
    last.current=JSON.stringify({...payload,finish:false});
    queue.current=queue.current.catch(()=>{}).then(async()=>{
      try{
        const response=await courseRequest(learningPath,{method:"POST",body:payload,keepalive:true});
        if(alive.current){setWatched(response.watchedPercent??0);setTrackingError("");
          if(response.completion?.progress){completion.current?.(response.completion.progress);setDone(true);}
        }
      }catch{last.current="";if(alive.current)setTrackingError("Video progress could not be saved. It will retry when you play or pause.");}
    });
  },[learner,learningPath]);
  useEffect(()=>{
    alive.current=true;
    return()=>{alive.current=false;};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();let timer;
    async function load(){
      try{
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(25000)]);
        const data=accessLoader?await accessLoader(signal):await courseRequest(path,{signal});
        if(controller.signal.aborted)return;
        const url=new URL(data.playbackUrl);
        if(data.kind!=="video"||url.origin!=="https://stream.mux.com")throw new Error("Video access unavailable.");
        if(learningPath&&!tracking.current){
          try{
            const p=await courseRequest(learningPath,{method:"POST",body:{action:draft?"caption_list":"study"},signal:controller.signal});
            if(controller.signal.aborted)return;
            if(learner){resume.current=Number(p.position)||0;coverage.current=p.ranges??[];setWatched(p.watchedPercent??0);setResumeLabel(resume.current);}
            setTracks(p.tracks??[]);tracking.current=true;setTrackingError("");
          }catch{if(!controller.signal.aborted)setTrackingError("Video progress or captions are temporarily unavailable. Retry video to reload them.");}
        }
        if(controller.signal.aborted)return;
        setAccess(data);setError("");
        timer=setTimeout(load,240000);
      }catch(err){if(!controller.signal.aborted){setAccess(null);setError(err.message);}}
    }
    load();return()=>{controller.abort();clearTimeout(timer);};
  },[path,learningPath,learner,draft,retry,accessLoader]);
  // Native text tracks work with both HLS.js and native mobile HLS. Use blob
  // URLs only for authorized, bounded, validated WebVTT returned by our API.
  useEffect(()=>{
    const el=media.current;if(!el||!tracks.length)return;
    const nodes=tracks.map(t=>{
      const node=document.createElement("track");
      node.kind=t.kind;node.srclang=t.language;node.label=t.label;
      node.src=URL.createObjectURL(new Blob([t.vtt],{type:"text/vtt"}));
      el.append(node);return node;
    });
    return()=>{for(const node of nodes){node.remove();URL.revokeObjectURL(node.src);}};
  },[tracks]);
  function changeCaption(value){
    setSelected(value);
    selectTextTrack(media.current,value);
  }
  useEffect(()=>{
    const el=media.current;if(!el||!access)return;
    let disposed=false,hls;
    function restore(){
      const pos=resumePosition(resume.current,el.duration);
      if(pos>0)el.currentTime=pos;
      el.playbackRate=speedRef.current;
      if(playing.current)el.play().catch(()=>{});
    }
    function fail(){if(!disposed)setError("Video playback interrupted. Select Retry video.");}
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
    attach();return()=>{disposed=true;
      if(Number.isFinite(el.duration)){save(false,el);resume.current=el.currentTime||0;playing.current=!el.paused&&!el.ended;}
      el.pause();el.removeEventListener("loadedmetadata",restore);el.removeEventListener("error",fail);
      hls?.destroy();el.removeAttribute("src");el.load();};
  },[access,save]);
  useEffect(()=>{
    const el=media.current;
    const persist=()=>{if(el&&Number.isFinite(el.duration))save(false,el);};
    function visibility(){if(document.visibilityState==="hidden")persist();}
    window.addEventListener("pagehide",persist);document.addEventListener("visibilitychange",visibility);
    return()=>{window.removeEventListener("pagehide",persist);document.removeEventListener("visibilitychange",visibility);};
  },[save]);
  return <div className="space-y-2 min-w-0">
    {!access&&!error&&<p role="status" className="text-sm text-[#68758c]">Loading video…</p>}
    {error&&<div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error} <button type="button" onClick={()=>{setError("");setRetry(v=>v+1);}} className="font-bold underline">Retry video</button></div>}
    <video ref={media} controls playsInline preload="metadata" className="aspect-video w-full rounded-xl bg-black"
      onTimeUpdate={e=>{if(Date.now()-lastTime.current>=20000&&!e.currentTarget.paused){lastTime.current=Date.now();save();}}}
      onPause={e=>{if(!e.currentTarget.ended)save();}} onEnded={()=>save(true)}
      onRateChange={e=>{const rate=e.currentTarget.playbackRate;if(SPEEDS.includes(rate)){speedRef.current=rate;setSpeed(rate);}}}/>
    <div className="flex flex-wrap gap-3 items-center text-sm">
      <label className="flex gap-2 items-center">Playback speed<select aria-label="Playback speed" className="rounded-lg border px-2 py-2" value={speed} onChange={e=>{const v=Number(e.target.value);speedRef.current=v;setSpeed(v);if(media.current)media.current.playbackRate=v;}}>{SPEEDS.map(s=><option key={s} value={s}>{s}×</option>)}</select></label>
      {tracks.length>0&&<label className="flex gap-2 items-center">Captions / subtitles<select aria-label="Captions or subtitles" className="rounded-lg border px-2 py-2" value={selected} onChange={e=>changeCaption(e.target.value)}><option value="off">Off</option>{tracks.map((t,i)=><option key={t.language+":"+t.kind} value={i}>{t.label} ({t.kind})</option>)}</select></label>}
    </div>
    {learner&&<div className="text-sm text-[#576782] space-y-1">
      <p>{watched}% video watched{resumeLabel>0&&watched<100?" · Saved position "+Math.floor(resumeLabel/60)+":"+String(Math.floor(resumeLabel%60)).padStart(2,"0"):""}</p>
      <progress aria-label="Video watched" className="w-full accent-[#26469b]" value={watched} max={100}/>
      {done&&<p role="status" className="font-semibold text-emerald-800">Lesson completion updated.</p>}
    </div>}
    {trackingError&&<p role="status" className="text-sm text-amber-800">{trackingError} <button type="button" onClick={()=>setRetry(v=>v+1)} className="underline">Retry video</button></p>}
  </div>;
}

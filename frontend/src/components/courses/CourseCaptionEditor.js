"use client";
import {useEffect,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";
const field="w-full rounded-lg border border-[#ccd5e5] p-2 text-sm";
export default function CourseCaptionEditor({path,disabled,changed}){
 const [tracks,setTracks]=useState(null),[retry,setRetry]=useState(0),[language,setLanguage]=useState("en"),[label,setLabel]=useState("English");
 const [kind,setKind]=useState("captions"),[file,setFile]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{
  const c=new AbortController();
  courseRequest(path,{method:"POST",body:{action:"caption_list"},signal:c.signal})
   .then(r=>{if(!c.signal.aborted)setTracks(r.tracks);}).catch(e=>{if(!c.signal.aborted)setTracks({error:e.message});});
  return()=>c.abort();
 },[path,retry]);
 async function save(payload){
  setBusy(true);setError("");
  try{await courseRequest(path,{method:"POST",body:payload});setRetry(v=>v+1);setFile(null);changed?.();}
  catch(e){setError(e.message);}finally{setBusy(false);}
 }
 return <section className="space-y-2 border-t pt-3">
  <h4 className="font-semibold text-[#173472]">Captions and subtitles</h4>
  {tracks?.error?<p role="alert">{tracks.error} <button type="button" className="underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></p>:!tracks?<p>Loading caption tracks…</p>:<>
   {tracks.map(t=><div key={t.language+":"+t.kind} className="flex flex-wrap gap-2 justify-between text-sm"><span>{t.label} · {t.kind}</span><button type="button" className="btn-secondary" disabled={busy||disabled} onClick={()=>{if(window.confirm("Remove this caption track?"))save({action:"caption_remove",language:t.language,kind:t.kind});}}>Remove</button></div>)}
   <form className="grid gap-2" onSubmit={async e=>{
    e.preventDefault();if(!file||file.size>32000){setError("Choose a WebVTT file up to 32 KB.");return;}
    try{await save({action:"caption_set",language,kind,label,vtt:await file.text()});}catch{setError("Unable to read caption file.");}
   }}>
    <label className="text-sm">Language code<input required className={field} maxLength={30} pattern="[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}" value={language} onChange={e=>setLanguage(e.target.value)} disabled={busy||disabled}/></label>
    <label className="text-sm">Display label<input required className={field} maxLength={60} value={label} onChange={e=>setLabel(e.target.value)} disabled={busy||disabled}/></label>
    <label className="text-sm">Type<select className={field} value={kind} onChange={e=>setKind(e.target.value)} disabled={busy||disabled}><option value="captions">Captions</option><option value="subtitles">Subtitles</option></select></label>
    <label className="text-sm">WebVTT file (up to 32 KB)<input key={retry} type="file" accept=".vtt,text/vtt" className={field} onChange={e=>setFile(e.target.files?.[0]??null)} disabled={busy||disabled}/></label>
    <p className="text-xs text-[#576782]">Upload a timed, plain-text .vtt file. Up to four language/type tracks; uploading the same language and type replaces its track.</p>
    <button className="btn-secondary" disabled={busy||disabled||!file}>Save caption track</button>
   </form>
  </>}
  {error&&<p role="alert" className="text-red-800 text-sm">{error}</p>}
 </section>;
}

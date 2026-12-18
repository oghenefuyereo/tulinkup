"use strict";
const {actor,object,text,uuid,invalid}=require("./courseDraftService");
const TRACK_MAX=32000;
function normalizeVtt(raw){
 if(typeof raw!=="string"||Buffer.byteLength(raw,"utf8")>TRACK_MAX||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw))invalid();
 const clean=raw.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trimEnd()+"\n";
 if(!clean.startsWith("WEBVTT\n\n"))invalid();
 const ts=/^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;
 const seconds=t=>{const m=ts.exec(t);return m?Number(m[1]??0)*3600+Number(m[2])*60+Number(m[3])+Number(m[4])/1000:NaN;};
 const blocks=clean.slice(8).trim().split(/\n{2,}/);
 if(!blocks.length||blocks.length>2000)invalid();
 for(const block of blocks){
  const lines=block.split("\n");
  if(!lines[0].includes("-->")){if(/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0]))invalid();lines.shift();}
  const timing=lines.shift()?.match(/^([^ ]+) --> ([^ ]+)$/);
  if(!timing||!lines.length||!lines.some(l=>l.trim())||lines.some(l=>l.includes("-->")||/[<>]/.test(l)))invalid();
  const [start,end]=timing.slice(1).map(seconds);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end>7202)invalid();
 }
 if(Buffer.byteLength(clean,"utf8")>TRACK_MAX)invalid();
 return clean;
}
function phase11Methods(run,scope){
 return {videoLearning(u,c,l,m,b){
  const action=b?.action,ids=[actor(u),uuid(c),uuid(l),uuid(m),scope,action];
  if(action==="study"||action==="caption_list"){
   object(b,["action"]);if(action==="caption_list")actor(u,true);
   return run("videoLearning",[...ids,"{}"]);
  }
  if(action==="save"){
   object(b,["action","position","ranges","finish"]);
   if(typeof b.position!=="number"||!Number.isFinite(b.position)||b.position<0||b.position>7202||typeof b.finish!=="boolean"||!Array.isArray(b.ranges)||b.ranges.length>120)invalid();
   for(const r of b.ranges)if(!Array.isArray(r)||r.length!==2||!r.every(Number.isInteger)||r[0]<0||r[1]>7200||r[0]>=r[1])invalid();
   return run("videoLearning",[...ids,JSON.stringify({position:Math.round(b.position*1000)/1000,ranges:b.ranges,finish:b.finish})]);
  }
  actor(u,true);
  if(!["caption_set","caption_remove"].includes(action))invalid();
  object(b,["action","language","kind",...(action==="caption_set"?["label","vtt"]:[])]);
  const language=text(b.language,2,30).toLowerCase();
  if(!/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/.test(language)||!["captions","subtitles"].includes(b.kind))invalid();
  const payload={language,kind:b.kind};
  if(action==="caption_set"){payload.label=text(b.label,1,60);payload.vtt=normalizeVtt(b.vtt);}
  return run("videoLearning",[...ids,JSON.stringify(payload)]);
 }};
}
module.exports={phase11Methods,normalizeVtt,TRACK_MAX};

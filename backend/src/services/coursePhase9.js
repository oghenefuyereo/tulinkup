"use strict";
const {actor,object,text,uuid,invalid}=require("./courseDraftService");
const integer=(v,min,max)=>{if(!Number.isInteger(v)||v<min||v>max)invalid();return v;};
function phase9Methods(run,scope){
 return {
  gradebook(u,c,b){object(b,["offset"]);return run("gradebook",[actor(u),uuid(c),scope,integer(b.offset,0,100000)]);},
  completionPolicy(u,c,b){object(b,["manualPassPercent"]);return run("completionPolicy",[actor(u,true),uuid(c),scope,integer(b.manualPassPercent,0,100)]);},
  makeup(u,c,b){
   const a=b?.action;
   const ids=[actor(u),uuid(c),scope,a];
   if(a==="list"){
    object(b,["action","offset"],["lessonId"]);
    return run("makeup",[...ids,b.lessonId===undefined?null:uuid(b.lessonId),null,null,null,null,null,integer(b.offset,0,100000)]);
   }
   if(a==="request"){
    object(b,["action","lessonId","note"]);
    return run("makeup",[...ids,uuid(b.lessonId),null,null,text(b.note,1,1000),null,null,null]);
   }
   actor(u,true);
   if(!["schedule","complete","decline"].includes(a))invalid();
   object(b,["action","requestId","version","note",...(a==="schedule"?["startsAt","minutes"]:[])]);
   let start=null,minutes=null;
   if(a==="schedule"){
    start=b.startsAt;minutes=integer(b.minutes,15,120);
    if(typeof start!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(start)||!Number.isFinite(Date.parse(start))||new Date(start).toISOString()!==start)invalid();
   }
   return run("makeup",[...ids,null,uuid(b.requestId),uuid(b.version),text(b.note,1,1000),start,minutes,null]);
  }
 };
}
module.exports={phase9Methods};

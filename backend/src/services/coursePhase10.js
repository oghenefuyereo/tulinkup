"use strict";
const {actor,object,text,uuid,invalid}=require("./courseDraftService");
function phase10Methods(run,scope){
 return {
  notices(u,c,b){
   const ids=[actor(u),uuid(c),scope,b?.action];
   if(b?.action==="list"){
    object(b,["action","offset"]);
    if(!Number.isInteger(b.offset)||b.offset<0||b.offset>100000)invalid();
    return run("notices",[...ids,null,null,null,null,b.offset]);
   }
   actor(u,true);
   if(b?.action==="publish"){
    object(b,["action","announcementId","title","body"]);
    return run("notices",[...ids,uuid(b.announcementId),text(b.title,1,150),text(b.body,1,4000),null,null]);
   }
   if(b?.action==="deadline"){
    object(b,["action","activityId","dueAt"]);
    const due=b.dueAt;
    if(due!==null&&(typeof due!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(due)||!Number.isFinite(Date.parse(due))||new Date(due).toISOString()!==due))invalid();
    return run("notices",[...ids,uuid(b.activityId),null,null,due,null]);
   }
   invalid();
  },
  dueNotifications(){return run("dueNotifications",[scope]);}
 };
}
module.exports={phase10Methods};

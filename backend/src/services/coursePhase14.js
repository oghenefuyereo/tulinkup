"use strict";
const {actor,object,text,uuid,choice}=require("./courseDraftService");
const REASONS=["inappropriate_content","misleading","harassment","copyright","safety","other"];
function phase14Methods(run,scope){
 return {
  analytics(u,c,b){object(b,[]);return run("analytics",[actor(u,true),uuid(c),scope]);},
  moderation(u,c,b){object(b,["action"]);return run("moderation",[actor(u,true),uuid(c),scope,choice(b.action,["status","submit"])]);},
  report(u,c,b){object(b,["reason","detail"]);return run("report",[actor(u),uuid(c),scope,choice(b.reason,REASONS),text(b.detail,1,2000)]);}
 };
}
module.exports={phase14Methods,REASONS};
